import { execFileSync } from "node:child_process";

// Vercel Ignored Build Step: exit 0 skips a deployment; exit 1 continues.
// Fail open: if Git history cannot be inspected, always run the build.
let changedFiles;
try {
  changedFiles = execFileSync("git", ["diff", "--name-only", "HEAD^", "HEAD"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\\n")
    .filter(Boolean);
} catch {
  console.log("Could not inspect the commit diff; continuing with the build.");
  process.exit(1);
}

if (changedFiles.length === 0) {
  console.log("No changed files detected; continuing with the build.");
  process.exit(1);
}

const documentationOnly = changedFiles.every(
  (file) => file === "README.md" || file.startsWith("docs/"),
);

if (documentationOnly) {
  console.log("Only README/docs content changed; skipping the Vercel build.");
  process.exit(0);
}

console.log("Application or configuration files changed; continuing with the build.");
process.exit(1);
