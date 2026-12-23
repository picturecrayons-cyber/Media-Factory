import { describe, expect, it } from "vitest";

type Readiness = { ready: boolean; blockers: string[]; published: boolean } | undefined;

function publicationState(readiness: Readiness, preflightEligible?: boolean) {
  const published = Boolean(readiness?.published);
  const verified = Boolean(readiness);
  const blocked = !verified || Boolean(readiness && (!readiness.ready || readiness.blockers.length > 0)) || preflightEligible === false;
  return { published, verified, blocked, publishDisabled: blocked || published };
}

describe("Publishing fail-closed readiness", () => {
  it("disables Publish when readiness is missing", () => {
    expect(publicationState(undefined).publishDisabled).toBe(true);
  });
  it("blocks a server-reported gate failure", () => {
    expect(publicationState({ ready: false, blockers: ["Legal pending"], published: false }).publishDisabled).toBe(true);
  });
  it("keeps a valid published record distinct", () => {
    expect(publicationState({ ready: true, blockers: [], published: true })).toMatchObject({ published: true, verified: true });
  });
  it("does not treat licensing status as publication readiness", () => {
    expect(publicationState(undefined, true).blocked).toBe(true);
  });
});
