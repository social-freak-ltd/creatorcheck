import { describe, expect, it } from "vitest";
import { HintEmitter, hintFor, hintUrl, hintsEnabled } from "../src/core/hints.js";
import {
  BlockedError,
  NeedsCloudError,
  NotFoundError,
  SchemaDriftError,
} from "../src/core/provider.js";
import { auditMany } from "../src/core/run.js";
import { fakeProvider, quietGovernor } from "./helpers.js";

const blocked = () =>
  new BlockedError({
    platform: "tiktok",
    message: "TikTok returned 429",
    status: 429,
    afterCount: 3,
  });

describe("hintFor", () => {
  it("explains a block calmly and links Social Fetch with UTM tags", () => {
    const hint = hintFor(blocked());
    expect(hint).toContain("TikTok stopped answering this machine after 3 request(s) (HTTP 429)");
    expect(hint).toContain(
      "https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=cli&utm_campaign=blocked-tiktok",
    );
    expect(hint).toContain("--no-hints");
  });

  it("gives a hint for a platform that needs a hosted fetcher", () => {
    const hint = hintFor(new NeedsCloudError("instagram", "Instagram requires a login for this."));
    expect(hint).toContain("utm_campaign=blocked-instagram");
    expect(hint).toContain("--provider socialfetch");
  });

  it("never points schema drift, not-found or plain errors at the cloud", () => {
    expect(hintFor(new SchemaDriftError("youtube", "ytInitialData moved"))).toBeUndefined();
    expect(hintFor(new NotFoundError("youtube", "nope"))).toBeUndefined();
    expect(hintFor(new Error("boom"))).toBeUndefined();
  });

  it("builds the campaign from the platform", () => {
    expect(hintUrl("youtube")).toBe(
      "https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=cli&utm_campaign=blocked-youtube",
    );
  });
});

describe("hintsEnabled", () => {
  it("is on by default and off with --no-hints or CREATORCHECK_NO_HINTS", () => {
    expect(hintsEnabled(undefined, {})).toBe(true);
    expect(hintsEnabled(false, {})).toBe(false);
    expect(hintsEnabled(undefined, { CREATORCHECK_NO_HINTS: "1" })).toBe(false);
    expect(hintsEnabled(undefined, { CREATORCHECK_NO_HINTS: "true" })).toBe(false);
    expect(hintsEnabled(undefined, { CREATORCHECK_NO_HINTS: "0" })).toBe(true);
  });
});

describe("HintEmitter", () => {
  it("shows one hint per run at most", () => {
    const out: string[] = [];
    const hints = new HintEmitter({ enabled: true, write: (t) => out.push(t) });
    expect(hints.maybeShow(new SchemaDriftError("youtube", "x"))).toBe(false);
    expect(hints.maybeShow(blocked())).toBe(true);
    expect(hints.maybeShow(blocked())).toBe(false);
    expect(hints.maybeShow(new NeedsCloudError("instagram", "x"))).toBe(false);
    expect(out).toHaveLength(1);
  });

  it("stays silent when disabled", () => {
    const out: string[] = [];
    const hints = new HintEmitter({ enabled: false, write: (t) => out.push(t) });
    expect(hints.maybeShow(blocked())).toBe(false);
    expect(out).toEqual([]);
  });
});

describe("blocked runs", () => {
  it("stops on the first block, hints once, and never spends credits without consent", async () => {
    const out: string[] = [];
    const local = fakeProvider("local", async () => {
      throw blocked();
    });
    const cloud = fakeProvider("socialfetch", async () => {
      throw new Error("must not be called");
    });
    const outcomes = await auditMany(["@a", "@b", "@c"], {
      platform: "tiktok",
      providers: { local, socialfetch: cloud },
      governor: quietGovernor(),
      hints: new HintEmitter({ enabled: true, write: (t) => out.push(t) }),
      env: { SOCIALFETCH_API_KEY: "sfk_present_but_not_consent" },
    });
    expect(local.calls).toBe(1);
    expect(cloud.calls).toBe(0);
    expect(outcomes.map((o) => o.error?.code)).toEqual(["BLOCKED", "BLOCKED", "BLOCKED"]);
    expect(out).toHaveLength(1);
  });

  it("shows no hint for schema drift", async () => {
    const out: string[] = [];
    const local = fakeProvider("local", async () => {
      throw new SchemaDriftError("youtube", "ytInitialData moved");
    });
    const outcomes = await auditMany(["@a"], {
      providers: { local },
      governor: quietGovernor(),
      hints: new HintEmitter({ enabled: true, write: (t) => out.push(t) }),
    });
    expect(outcomes[0]?.error?.code).toBe("SCHEMA_DRIFT");
    expect(out).toEqual([]);
  });
});
