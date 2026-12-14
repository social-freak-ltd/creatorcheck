import { readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BlockedError, NotFoundError, SchemaDriftError } from "../src/core/provider.js";
import { createLocalProvider } from "../src/providers/local/index.js";
import {
  type CreatorPlatform,
  CreatorProfileSchema,
  PostSampleSchema,
} from "../src/schema/audit.js";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(async () => {}) }));
beforeEach(() => {
  vi.clearAllMocks();
});

const local = createLocalProvider();
function fixture(path: string) {
  return readFileSync(new URL(`./fixtures/${path}.html`, import.meta.url), "utf8");
}
const pages = {
  youtube: fixture("youtube/channel"),
  tiktok: fixture("tiktok/profile"),
  instagram: fixture("instagram/profile"),
};
const watch = fixture("youtube/watch");

function responses(...queue: (string | Response)[]) {
  return vi.fn<typeof fetch>(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error("Unexpected network request");
    return typeof next === "string" ? new Response(next) : next;
  });
}

function lookup(
  platform: CreatorPlatform,
  fetchImpl: typeof fetch,
  limit = 5,
  includeShorts = false,
) {
  return local.fetchCreator(
    { platform, handleOrUrl: "@demo", limit, includeShorts },
    { fetchImpl },
  );
}

describe("local provider", () => {
  it("describes platform limits", () => {
    expect(local.id).toBe("local");
    expect(local.supports("youtube").level).toBe("yes");
    expect(local.supports("tiktok").level).toBe("limited");
    expect(local.supports("instagram")).toMatchObject({
      level: "limited",
      reason: expect.stringContaining("3–10"),
    });
  });

  it.each(["youtube", "instagram", "tiktok"] as const)(
    "checks a public %s profile with one request",
    async (platform) => {
      const fetchImpl = responses(pages[platform]);
      expect(await local.doctor?.(platform, { fetchImpl })).toMatchObject({
        platform,
        reachable: true,
        status: 200,
        latencyMs: expect.any(Number),
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(pause).not.toHaveBeenCalled();
    },
  );

  it.each(["youtube", "instagram", "tiktok"] as const)(
    "reports a %s block without retrying",
    async (platform) => {
      const fetchImpl = responses(new Response(null, { status: 429 }));
      expect(await local.doctor?.(platform, { fetchImpl })).toMatchObject({
        platform,
        reachable: false,
        status: 429,
        detail: expect.stringContaining("429"),
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it("reports network errors without claiming a response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    expect(await local.doctor?.("youtube", { fetchImpl })).toMatchObject({
      reachable: false,
      status: undefined,
      detail: "offline",
    });
  });

  it.each(["youtube", "instagram", "tiktok"] as const)(
    "maps %s HTTP 404 to not found",
    async (platform) => {
      await expect(
        lookup(platform, responses(new Response(null, { status: 404 }))),
      ).rejects.toBeInstanceOf(NotFoundError);
    },
  );

  it("keeps requests on the platform host", async () => {
    const fetchImpl = responses();
    await expect(
      local.fetchCreator(
        { platform: "youtube", handleOrUrl: "https://youtube.com.invalid/@demo", limit: 1 },
        { fetchImpl },
      ),
    ).rejects.toThrow(TypeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("YouTube", () => {
  it("reads videos in order, excludes Shorts and duplicates, and throttles the first three watch requests", async () => {
    const fetchImpl = responses(pages.youtube, watch, watch, watch);
    const { profile, posts } = await local.fetchCreator(
      { platform: "youtube", handleOrUrl: "https://www.youtube.com/@demo/videos?view=0", limit: 4 },
      { fetchImpl },
    );
    expect(CreatorProfileSchema.parse(profile)).toMatchObject({
      platform: "youtube",
      displayName: "Synthetic Channel",
      handle: "demo",
      id: "UC0000000000000000000000",
      followers: 1250000,
      totalPosts: 2456,
    });
    expect(posts.map((post) => PostSampleSchema.parse(post).id)).toEqual([
      "long-first",
      "long-modern",
      "long-third",
      "long-fourth",
    ]);
    expect(posts[0]).toMatchObject({
      kind: "long_form",
      durationSec: 3723,
      title: "Test long-first",
      publishedAt: "2 weeks ago",
      views: 123456,
      likes: 12345,
      comments: 1234,
    });
    expect(posts[1]).toMatchObject({
      views: 1300000,
      durationSec: 480,
      publishedAt: "3 days ago",
      title: "Modern video",
    });
    expect(posts[3]?.likes).toBeUndefined();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://www.youtube.com/@demo/videos",
      ...posts.slice(0, 3).map((post) => post.url),
    ]);
    expect(pause).toHaveBeenCalledTimes(3);
    expect(pause).toHaveBeenCalledWith(1000, undefined, expect.anything());
  });
  it("includes Shorts identified by duration or URL when requested", async () => {
    const { posts } = await lookup("youtube", responses(pages.youtube), 2, true);
    expect(posts.map((post) => [post.kind, post.durationSec, post.url])).toEqual([
      ["short", 60, "https://www.youtube.com/shorts/tiny"],
      ["short", 122, "https://www.youtube.com/shorts/linked"],
    ]);
  });
  it("keeps missing watch metadata unknown", async () => {
    const { posts } = await lookup(
      "youtube",
      responses(
        pages.youtube,
        new Response(null, { status: 404 }),
        "<script>var ytInitialData = {};</script>",
      ),
      2,
    );
    expect(posts).toHaveLength(2);
    for (const post of posts) {
      expect(post.likes).toBeUndefined();
      expect(post.comments).toBeUndefined();
    }
  });
  it("leaves compact watch counts unknown instead of treating them as exact", async () => {
    const rounded = watch
      .replace("12,345 other people", "12.3K other people")
      .replace("1,234", "1.2K");
    const { posts } = await lookup("youtube", responses(pages.youtube, rounded), 1);
    expect(posts[0]?.likes).toBeUndefined();
    expect(posts[0]?.comments).toBeUndefined();
  });
  it("stops immediately on a watch-page block", async () => {
    const fetchImpl = responses(pages.youtube, new Response(null, { status: 429 }));
    await expect(lookup("youtube", fetchImpl)).rejects.toMatchObject({
      code: "BLOCKED",
      status: 429,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it.each([
    "<title>Before you continue to YouTube</title>",
    "Sign in to confirm you’re not a bot",
    new Response(null, { status: 302, headers: { location: "https://consent.youtube.com/m" } }),
  ])("stops on consent or bot checks", async (page) => {
    await expect(lookup("youtube", responses(page))).rejects.toBeInstanceOf(BlockedError);
  });
  it.each([
    "no data",
    "<script>var ytInitialData = {};</script>",
    pages.youtube.replace("richGridRenderer", "unknownGrid"),
    pages.youtube
      .replaceAll("videoRenderer", "unknownVideo")
      .replaceAll("lockupViewModel", "unknownLockup"),
  ])("identifies channel schema drift", async (html) => {
    await expect(lookup("youtube", responses(html))).rejects.toBeInstanceOf(SchemaDriftError);
  });
});

describe("TikTok", () => {
  it("accepts a public TikTok profile without a video list", async () => {
    const { profile, posts } = await lookup(
      "tiktok",
      responses(pages.tiktok.replace("webapp.user-post", "unavailable")),
    );
    expect(profile.followers).toBe(4321);
    expect(posts).toEqual([]);
  });
  it("reads the public profile, stats and timestamps", async () => {
    const fetchImpl = responses(pages.tiktok);
    const { profile, posts } = await lookup("tiktok", fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://www.tiktok.com/@demo");
    expect(CreatorProfileSchema.parse(profile)).toMatchObject({
      followers: 4321,
      totalPosts: 50,
      verified: false,
      bio: "Synthetic bio",
    });
    expect(PostSampleSchema.parse(posts[0])).toMatchObject({
      kind: "short",
      durationSec: 20,
      views: 700,
      likes: 24,
      shares: 5,
      comments: 0,
      publishedAt: "2024-01-01T00:00:00.000Z",
    });
    expect(posts[1]?.views).toBe(1000);
    expect(posts[1]?.likes).toBeUndefined();
  });
  it.each([
    "<title>Security Check</title>",
    '<div id="captcha"></div>',
    "",
    "<script id='__UNIVERSAL_DATA_FOR_REHYDRATION__'>{}</script>",
  ])("treats challenges and empty hydration as blocked", async (html) => {
    await expect(lookup("tiktok", responses(html))).rejects.toBeInstanceOf(BlockedError);
  });
});

describe("Instagram", () => {
  it("reads public Open Graph counts without inferring engagement or making extra requests", async () => {
    const fetchImpl = responses(fixture("instagram/public"));
    const { profile, posts } = await lookup("instagram", fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://www.instagram.com/demo/");
    expect(profile).toMatchObject({
      displayName: "Demo & Co",
      followers: 1200000,
      totalPosts: 1234,
    });
    expect(posts).toEqual([]);
  });
  it("reads an embedded timeline and preserves unknown media counts", async () => {
    const { profile, posts } = await lookup("instagram", responses(pages.instagram));
    expect(CreatorProfileSchema.parse(profile)).toMatchObject({
      followers: 101,
      totalPosts: 51,
      verified: true,
      bio: "Synthetic bio",
    });
    expect(PostSampleSchema.parse(posts[0])).toMatchObject({
      kind: "reel",
      id: "900",
      title: "Demo reel",
      views: 300,
      likes: 22,
      comments: 4,
    });
    expect(posts[1]).toMatchObject({ kind: "post", likes: 0 });
    expect(posts[1]?.views).toBeUndefined();
  });
  it.each([
    new Response(null, { status: 302, headers: { location: "/accounts/login/?next=/demo/" } }),
    new Response(null, { status: 401 }),
    new Response(null, { status: 429 }),
    "<title>Login • Instagram</title>",
    '{"message":"challenge_required"}',
  ])("never retries a login or challenge wall", async (page) => {
    const fetchImpl = responses(page);
    await expect(lookup("instagram", fetchImpl)).rejects.toBeInstanceOf(BlockedError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });
});
