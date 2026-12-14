import { Governor } from "../src/core/governor.js";
import type { CreatorSnapshot, Provider } from "../src/core/provider.js";
import type { ContentKind, CreatorPlatform, PostSample } from "../src/schema/audit.js";

export const NOW = new Date("2026-12-14T12:00:00.000Z");
const DAY = 86_400_000;

export function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY).toISOString();
}

let seq = 0;

export function post(
  views: number,
  likeRatePct: number,
  options: { commentRatePct?: number; kind?: ContentKind; ageDays?: number | null } = {},
): PostSample {
  seq++;
  const ageDays = options.ageDays === undefined ? 10 + seq : options.ageDays;
  return {
    id: `p${seq}`,
    url: `https://www.youtube.com/watch?v=p${seq}`,
    kind: options.kind ?? "long_form",
    ...(ageDays === null ? {} : { publishedAt: daysAgo(ageDays) }),
    views,
    likes: Math.round((views * likeRatePct) / 100),
    comments: Math.round((views * (options.commentRatePct ?? 0.15)) / 100),
  };
}

export function snapshot(
  posts: PostSample[],
  options: { platform?: CreatorPlatform; followers?: number; handle?: string } = {},
): CreatorSnapshot {
  const platform = options.platform ?? "youtube";
  const handle = options.handle ?? "creator";
  return {
    profile: {
      platform,
      handle,
      url:
        platform === "youtube"
          ? `https://www.youtube.com/@${handle}`
          : platform === "tiktok"
            ? `https://www.tiktok.com/@${handle}`
            : `https://www.instagram.com/${handle}/`,
      followers: options.followers ?? 200_000,
    },
    posts,
  };
}

/** A healthy, authentic long-form channel: ~4% likes, tight view spread. */
export function healthyPosts(): PostSample[] {
  return [42_000, 38_500, 45_100, 40_200, 51_000, 36_800, 44_000, 39_900, 47_300, 41_600].map(
    (v, i) => post(v, 3.6 + (i % 3) * 0.4, { commentRatePct: 0.2 }),
  );
}

/** A view-botted channel: big round view counts, almost no likes (0.05%). */
export function botFarmPosts(): PostSample[] {
  return [120_000, 118_000, 125_000, 121_500, 119_000, 123_000, 117_500, 124_000].map((v) =>
    post(v, 0.05, { commentRatePct: 0.002 }),
  );
}

/** Real engagement, but one viral video drags the mean far above the median. */
export function outlierPosts(): PostSample[] {
  return [
    ...[9_800, 10_400, 11_000, 9_500, 10_100, 10_700, 9_900, 10_300, 10_000].map((v) =>
      post(v, 4.2),
    ),
    post(600_000, 3.1),
  ];
}

export function quietGovernor(): Governor {
  return new Governor({ sleep: async () => {}, minSpacingMs: 0, jitterMs: 0 });
}

export function fakeProvider(
  id: "local" | "socialfetch",
  impl: Provider["fetchCreator"],
  supports: Provider["supports"] = () => ({ level: "yes", reason: "test" }),
): Provider & { calls: number } {
  const provider = {
    id,
    calls: 0,
    supports,
    async fetchCreator(...args: Parameters<Provider["fetchCreator"]>) {
      provider.calls++;
      return impl(...args);
    },
  };
  return provider;
}
