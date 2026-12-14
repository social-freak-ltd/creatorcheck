import { describe, expect, it } from "vitest";
import {
  AuthError,
  CreatorCheckError,
  NotFoundError,
  SchemaDriftError,
} from "../src/core/provider.js";
import { auditCreator } from "../src/core/run.js";
import { SocialFetchProvider, USER_AGENT } from "../src/providers/socialfetch/index.js";
import { normalizeDate } from "../src/providers/socialfetch/map.js";
import { NOW, daysAgo, fakeProvider, quietGovernor } from "./helpers.js";

interface Call {
  url: URL;
  headers: Record<string, string>;
}

type Route = (url: URL) => { status?: number; body: unknown; headers?: Record<string, string> };

function mockFetch(route: Route) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: { ...(init?.headers as Record<string, string>) } });
    const r = route(url);
    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...r.headers },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const meta = (credits = 1) => ({
  requestId: "req_test",
  creditsCharged: credits,
  version: "v1",
  fetchedAt: NOW.toISOString(),
});

const ytVideos = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `vid${from + i}`,
    url: `https://www.youtube.com/watch?v=vid${from + i}`,
    title: `Video ${from + i}`,
    viewCount: 40_000 + i * 500,
    likeCount: 1_600 + i * 20,
    commentCount: 80,
    publishedAt: daysAgo(10 + from + i),
    durationSeconds: 900,
  }));

function youtubeRoute(url: URL) {
  switch (url.pathname) {
    case "/v1/youtube/channel":
      return {
        body: {
          data: {
            lookupStatus: "found",
            channel: {
              platform: "youtube",
              handle: "@fireship",
              displayName: "Fireship",
              profileUrl: "https://www.youtube.com/@fireship",
              platformUserId: "UCsBjURrPoezykLs9EqgamOA",
              verified: true,
            },
            metrics: { subscribers: 3_900_000, videos: 700, views: 600_000_000 },
          },
          meta: meta(),
        },
      };
    case "/v1/youtube/channels/videos":
      return url.searchParams.get("cursor")
        ? {
            body: {
              data: { lookupStatus: "found", videos: ytVideos(8, 8), page: { hasMore: false } },
              meta: meta(),
            },
          }
        : {
            body: {
              data: {
                lookupStatus: "found",
                videos: ytVideos(0, 8),
                page: { nextCursor: "c2", hasMore: true },
              },
              meta: meta(),
            },
          };
    case "/v1/youtube/channels/shorts":
      return {
        body: {
          data: {
            lookupStatus: "found",
            shorts: [{ id: "s1", viewCount: 90_000, likeCount: 4_000, publishDate: "2026-11-01" }],
          },
          meta: meta(),
        },
      };
    default:
      return {
        status: 404,
        body: { error: { code: "not_found", message: "no route", requestId: "x" } },
      };
  }
}

describe("SocialFetchProvider", () => {
  const provider = new SocialFetchProvider({ sleep: async () => {}, now: () => NOW });

  it("fetches a YouTube channel with the public endpoints, key and user agent", async () => {
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    let credits = 0;
    const snap = await provider.fetchCreator(
      { platform: "youtube", handleOrUrl: "@fireship", limit: 12 },
      {
        apiKey: "sfk_test",
        fetchImpl,
        onCredits: (n) => {
          credits += n;
        },
      },
    );
    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/v1/youtube/channel",
      "/v1/youtube/channels/videos",
      "/v1/youtube/channels/videos",
    ]);
    expect(calls[0]?.url.origin).toBe("https://api.socialfetch.dev");
    expect(calls[0]?.url.searchParams.get("handle")).toBe("fireship");
    expect(calls[1]?.url.searchParams.get("channelId")).toBe("UCsBjURrPoezykLs9EqgamOA");
    expect(calls[1]?.url.searchParams.get("includeExtras")).toBe("true");
    expect(calls[2]?.url.searchParams.get("cursor")).toBe("c2");
    for (const c of calls) {
      expect(c.headers["x-api-key"]).toBe("sfk_test");
      expect(c.headers["user-agent"]).toBe(USER_AGENT);
    }
    expect(USER_AGENT).toBe(
      "creatorcheck/0.1.0 (+https://github.com/social-freak-ltd/creatorcheck)",
    );
    expect(credits).toBe(3);
    expect(snap.profile).toMatchObject({
      handle: "fireship",
      followers: 3_900_000,
      verified: true,
    });
    expect(snap.posts).toHaveLength(12);
    expect(snap.posts[0]).toMatchObject({
      kind: "long_form",
      views: 40_000,
      likes: 1_600,
      comments: 80,
    });
  });

  it("adds Shorts only when asked", async () => {
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    const snap = await provider.fetchCreator(
      { platform: "youtube", handleOrUrl: "@fireship", limit: 4, includeShorts: true },
      { apiKey: "sfk_test", fetchImpl },
    );
    expect(calls.map((c) => c.url.pathname)).toContain("/v1/youtube/channels/shorts");
    expect(snap.posts.filter((p) => p.kind === "short")).toHaveLength(1);
    expect(snap.posts.find((p) => p.kind === "short")?.url).toBe(
      "https://www.youtube.com/shorts/s1",
    );
  });

  it("maps TikTok profiles and videos, skipping pinned posts", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname === "/v1/tiktok/profiles/creator") {
        return {
          body: {
            data: {
              lookupStatus: "found",
              profile: { handle: "creator", platformUserId: "6789" },
              metrics: { followers: 1_000_000, posts: 400 },
            },
            meta: meta(),
          },
        };
      }
      return {
        body: {
          data: {
            lookupStatus: "found",
            videos: [
              {
                id: "1",
                pinned: true,
                createdAt: daysAgo(400),
                stats: { views: 9_000_000, likes: 1 },
              },
              ...[1, 2, 3].map((i) => ({
                id: `v${i}`,
                caption: `clip ${i}`,
                createdAt: daysAgo(10 + i),
                durationMs: 30_000,
                stats: { views: 100_000 * i, likes: 8_000 * i, comments: 300, shares: 50 },
              })),
            ],
            page: { hasMore: false },
          },
          meta: meta(),
        },
      };
    });
    const snap = await provider.fetchCreator(
      { platform: "tiktok", handleOrUrl: "@creator", limit: 12 },
      { apiKey: "sfk_test", fetchImpl },
    );
    expect(calls[1]?.url.pathname).toBe("/v1/tiktok/profiles/creator/videos");
    expect(calls[1]?.url.searchParams.get("userId")).toBe("6789");
    expect(calls[1]?.url.searchParams.get("includePinned")).toBe("false");
    expect(snap.posts.map((p) => p.id)).toEqual(["v1", "v2", "v3"]);
    expect(snap.posts[0]).toMatchObject({
      kind: "short",
      views: 100_000,
      likes: 8_000,
      shares: 50,
      durationSec: 30,
      url: "https://www.tiktok.com/@creator/video/v1",
    });
  });

  it("reads Instagram Reels and drops hidden like counts", async () => {
    const { fetchImpl, calls } = mockFetch((url) => {
      if (url.pathname === "/v2/instagram/profiles/natgeo") {
        return {
          body: {
            data: {
              lookupStatus: "found",
              profile: { id: "787132", handle: "natgeo", metrics: { followers: 280_000_000 } },
            },
            meta: { ...meta(), version: "v2" },
          },
        };
      }
      return {
        body: {
          data: {
            lookupStatus: "found",
            media: [
              {
                id: "m1",
                shortcode: "ABC",
                kind: "reel",
                mediaType: "video",
                createdAt: daysAgo(20),
                metrics: { likeCount: 50_000, commentCount: 900, playCount: 2_000_000 },
              },
              {
                id: "m2",
                shortcode: "DEF",
                kind: "reel",
                mediaType: "video",
                metrics: { likeCount: 0, likesHidden: true, playCount: 1_000_000 },
              },
            ],
            page: { kind: "cursor", hasMore: false },
          },
          meta: { ...meta(), version: "v2" },
        },
      };
    });
    const snap = await provider.fetchCreator(
      { platform: "instagram", handleOrUrl: "https://www.instagram.com/natgeo/", limit: 12 },
      { apiKey: "sfk_test", fetchImpl },
    );
    expect(calls[1]?.url.pathname).toBe("/v2/instagram/profiles/natgeo/media");
    expect(calls[1]?.url.searchParams.get("tab")).toBe("reels");
    expect(snap.profile.followers).toBe(280_000_000);
    expect(snap.posts[0]).toMatchObject({ kind: "reel", views: 2_000_000, likes: 50_000 });
    expect(snap.posts[0]?.url).toBe("https://www.instagram.com/reel/ABC/");
    expect(snap.posts[1]?.likes).toBeUndefined();
  });

  it("refuses to run without an API key", async () => {
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    await expect(
      provider.fetchCreator({ platform: "youtube", handleOrUrl: "@x", limit: 3 }, { fetchImpl }),
    ).rejects.toBeInstanceOf(AuthError);
    expect(calls).toHaveLength(0);
  });

  it("maps API errors to typed errors", async () => {
    const run = (status: number, code: string) => {
      const { fetchImpl } = mockFetch(() => ({
        status,
        body: { error: { code, message: `${code} happened`, requestId: "r" } },
      }));
      return provider.fetchCreator(
        { platform: "youtube", handleOrUrl: "@x", limit: 3 },
        { apiKey: "sfk", fetchImpl },
      );
    };
    await expect(run(401, "unauthorized")).rejects.toBeInstanceOf(AuthError);
    await expect(run(402, "insufficient_credits")).rejects.toMatchObject({
      code: "INSUFFICIENT_CREDITS",
    });
    await expect(run(400, "bad_request")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(run(502, "lookup_failed")).rejects.toMatchObject({ code: "UPSTREAM_FAILED" });
  });

  it("turns a not_found lookup into NotFoundError and a bad shape into SchemaDriftError", async () => {
    const notFound = mockFetch(() => ({
      body: { data: { lookupStatus: "not_found" }, meta: meta() },
    }));
    await expect(
      provider.fetchCreator(
        { platform: "youtube", handleOrUrl: "@ghost", limit: 3 },
        { apiKey: "sfk", fetchImpl: notFound.fetchImpl },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const drift = mockFetch(() => ({ body: { data: { videos: "nope" }, meta: meta() } }));
    await expect(
      provider.fetchCreator(
        { platform: "youtube", handleOrUrl: "@x", limit: 3 },
        { apiKey: "sfk", fetchImpl: drift.fetchImpl },
      ),
    ).rejects.toBeInstanceOf(SchemaDriftError);
  });

  it("retries a 503 and then succeeds", async () => {
    let n = 0;
    const { fetchImpl, calls } = mockFetch((url) => {
      n++;
      if (n === 1) {
        return {
          status: 503,
          body: { error: { code: "temporarily_unavailable", message: "busy", requestId: "r" } },
        };
      }
      return youtubeRoute(url);
    });
    const snap = await provider.fetchCreator(
      { platform: "youtube", handleOrUrl: "@fireship", limit: 3 },
      { apiKey: "sfk", fetchImpl },
    );
    expect(calls[0]?.url.pathname).toBe(calls[1]?.url.pathname);
    expect(snap.posts).toHaveLength(3);
  });

  it("doctor spends nothing: it sends no API key", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      status: 401,
      body: { error: { code: "unauthorized", message: "Invalid API key.", requestId: "r" } },
    }));
    const result = await provider.doctor("youtube", { apiKey: "sfk", fetchImpl });
    expect(result.reachable).toBe(true);
    expect(calls[0]?.headers["x-api-key"]).toBeUndefined();
  });
});

describe("spend rule", () => {
  it("never calls Social Fetch when only the env key is present", async () => {
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    await expect(
      auditCreator("@fireship", {
        providers: { local: null },
        fetchImpl,
        env: { SOCIALFETCH_API_KEY: "sfk_env" },
      }),
    ).rejects.toMatchObject({ code: "LOCAL_UNAVAILABLE" });
    expect(calls).toHaveLength(0);
  });

  it("uses Social Fetch with --provider socialfetch and reads the env key then", async () => {
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    let credits = 0;
    const report = await auditCreator("@fireship", {
      provider: "socialfetch",
      fetchImpl,
      env: { SOCIALFETCH_API_KEY: "sfk_env" },
      providers: {
        socialfetch: new SocialFetchProvider({ sleep: async () => {}, now: () => NOW }),
      },
      onCredits: (n) => {
        credits += n;
      },
      now: NOW,
    });
    expect(report.source.provider).toBe("socialfetch");
    expect(report.verdict).toBe("green");
    expect(calls[0]?.headers["x-api-key"]).toBe("sfk_env");
    expect(credits).toBe(3);
  });

  it("falls back to Social Fetch on a block only with --fallback socialfetch", async () => {
    const { BlockedError } = await import("../src/core/provider.js");
    const local = fakeProvider("local", async () => {
      throw new BlockedError({ platform: "youtube", message: "429", status: 429 });
    });
    const { fetchImpl, calls } = mockFetch(youtubeRoute);
    const cloud = new SocialFetchProvider({ sleep: async () => {}, now: () => NOW });
    const opts = {
      fetchImpl,
      env: { SOCIALFETCH_API_KEY: "sfk_env" },
      governor: quietGovernor(),
      now: NOW,
    };
    await expect(
      auditCreator("@fireship", { ...opts, providers: { local, socialfetch: cloud } }),
    ).rejects.toMatchObject({ code: "BLOCKED" });
    expect(calls).toHaveLength(0);

    const report = await auditCreator("@fireship", {
      ...opts,
      governor: quietGovernor(),
      fallback: "socialfetch",
      providers: { local, socialfetch: cloud },
    });
    expect(report.source.provider).toBe("socialfetch");
    expect(calls.length).toBeGreaterThan(0);
  });

  it("does not fall back on errors a hosted fetch wouldn't fix", async () => {
    const local = fakeProvider("local", async () => {
      throw new CreatorCheckError("NOT_FOUND", "no such creator", "youtube");
    });
    const cloud = fakeProvider("socialfetch", async () => {
      throw new Error("must not be called");
    });
    await expect(
      auditCreator("@ghost", {
        fallback: "socialfetch",
        providers: { local, socialfetch: cloud },
        governor: quietGovernor(),
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(cloud.calls).toBe(0);
  });
});

describe("normalizeDate", () => {
  it("reads ISO dates, unix seconds and relative text", () => {
    expect(normalizeDate("2026-11-01", NOW)).toBe("2026-11-01T00:00:00.000Z");
    expect(normalizeDate(1_700_000_000, NOW)).toBe("2023-11-14T22:13:20.000Z");
    expect(normalizeDate("3 weeks ago", NOW)).toBe(daysAgo(21));
    expect(normalizeDate("Streamed 2 days ago", NOW)).toBe(daysAgo(2));
    expect(normalizeDate("yesterday-ish", NOW)).toBeUndefined();
  });
});
