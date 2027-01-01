import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const script = path.resolve("scripts/dit-agent-local.mjs");
const origin = "https://bridge.example";

async function startAgent(root) {
  const child = spawn(process.execPath, [script, root, "--camera", "A", "--card", "A001", "--origin", origin], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let errors = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  const deadline = Date.now() + 8000;
  while (!output.includes("Pairing token:") && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(errors || "DIT agent exited before starting");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const endpoint = output.match(/Local endpoint: (http:\/\/127\.0\.0\.1:\d+\/manifest)/)?.[1];
  const token = output.match(/Pairing token: ([a-f0-9]{64})/)?.[1];
  if (!endpoint || !token) {
    child.kill();
    throw new Error("DIT agent did not expose a valid endpoint and pairing token: " + output + errors);
  }
  return { child, endpoint, token, output: () => output, errors: () => errors };
}

async function stop(child) {
  if (child.exitCode === null) child.kill("SIGTERM");
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once("exit", resolve);
    setTimeout(resolve, 1000).unref();
  });
}

test("local DIT agent streams a card manifest and allows one origin-bound pairing", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dit-agent-card-"));
  let agent;
  try {
    await mkdir(path.join(root, "A001", "VIDEO"));
    await writeFile(path.join(root, "A001", "VIDEO", "clip001.mov"), Buffer.alloc(2 * 1024 * 1024, 7));
    await writeFile(path.join(root, "A001", "metadata.xml"), "<camera/>");
    agent = await startAgent(root);

    const preflight = await fetch(agent.endpoint, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
    assert.equal(preflight.headers.get("access-control-allow-private-network"), "true");

    const deniedOrigin = await fetch(agent.endpoint, {
      headers: { Origin: "https://attacker.example", Authorization: "Bearer " + agent.token },
    });
    assert.equal(deniedOrigin.status, 403);

    const deniedToken = await fetch(agent.endpoint, {
      headers: { Origin: origin, Authorization: "Bearer invalid" },
    });
    assert.equal(deniedToken.status, 401);

    const response = await fetch(agent.endpoint, {
      headers: { Origin: origin, Authorization: "Bearer " + agent.token },
    });
    assert.equal(response.status, 200);
    const manifest = await response.json();
    assert.equal(manifest.cameraUnit, "A");
    assert.equal(manifest.cardLabel, "A001");
    assert.equal(manifest.fileCount, 2);
    assert.equal(manifest.files.find((file) => file.relativePath.endsWith("clip001.mov")).sha256,
      createHash("sha256").update(Buffer.alloc(2 * 1024 * 1024, 7)).digest("hex"));
    assert.match(manifest.manifestSha256, /^[a-f0-9]{64}$/);
    assert.equal(response.headers.get("cache-control"), "no-store");
  } finally {
    if (agent) await stop(agent.child);
    await rm(root, { recursive: true, force: true });
  }
});

test("local DIT agent rejects symbolic links on a camera card", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dit-agent-symlink-"));
  const outside = path.join(root, "outside.mov");
  const card = path.join(root, "card");
  try {
    await mkdir(card);
    await writeFile(outside, "outside");
    await symlink(outside, path.join(card, "linked.mov"));
    const child = spawn(process.execPath, [script, card, "--camera", "B", "--card", "B001", "--origin", origin], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error("scanner did not terminate")); }, 8000);
      child.once("exit", (value) => { clearTimeout(timer); resolve(value); });
      child.once("error", reject);
    });
    assert.notEqual(code, 0);
    assert.match(stderr, /Symlink is not allowed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
