import { z } from "zod";
import {
  BlockedError,
  type CreatorSnapshot,
  NotFoundError,
  SchemaDriftError,
} from "../../core/provider.js";
import type { LocalRequest } from "./index.js";

export const doctorHandle = "tiktok";
const platform = "tiktok";
const count = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative())
  .optional();
const stats = z.object({ followerCount: count, videoCount: count });
const profile = z.object({
  user: z.object({
    id: z.string().optional(),
    uniqueId: z.string().min(1),
    nickname: z.string().optional(),
    signature: z.string().optional(),
    verified: z.boolean().optional(),
  }),
  stats: stats.optional(),
  statsV2: stats.optional(),
});
const videoStats = z.object({
  playCount: count,
  diggCount: count,
  commentCount: count,
  shareCount: count,
});
const videos = z.array(
  z.object({
    id: z.string().min(1),
    desc: z.string().optional(),
    createTime: count,
    video: z.object({ duration: count }).optional(),
    stats: videoStats.optional(),
    statsV2: videoStats.optional(),
  }),
);

const hydration = z.object({
  __DEFAULT_SCOPE__: z
    .object({
      "webapp.user-detail": z
        .object({
          statusMsg: z.string().nullish(),
          userInfo: z.record(z.string(), z.unknown()).nullish(),
          itemList: z.unknown(),
        })
        .nullish(),
      "webapp.user-post": z.object({ itemList: z.unknown() }).nullish(),
    })
    .nullish(),
});

function blocked() {
  return new BlockedError({
    platform,
    status: 200,
    message:
      "TikTok returned a challenge or empty profile data. Datacenter IPs and repeated local requests are often blocked.",
  });
}

export async function fetchCreator({
  handle,
  limit,
  read,
}: LocalRequest): Promise<CreatorSnapshot> {
  const html = await read(`https://www.tiktok.com/@${encodeURIComponent(handle)}`);
  const payload = html
    .match(
      /<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i,
    )?.[1]
    ?.trim();
  if (
    !payload ||
    /<title[^>]*>[^<]*(?:captcha|security check|verify)|\bid=["'][^"']*(?:captcha|challenge)|verify to continue/i.test(
      html,
    )
  )
    throw blocked();
  let data: unknown;
  try {
    data = JSON.parse(payload);
  } catch {
    throw new SchemaDriftError(platform, "Invalid TikTok hydration JSON.");
  }
  const parsed = hydration.safeParse(data);
  if (!parsed.success) {
    if (data === null) throw blocked();
    throw new SchemaDriftError(platform, "Unrecognized TikTok hydration data.");
  }
  const scope = parsed.data.__DEFAULT_SCOPE__;
  const detail = scope?.["webapp.user-detail"];
  if (!detail || /captcha|verify|challenge/i.test(detail.statusMsg ?? "")) throw blocked();
  if (/not found|doesn.t exist|couldn.t find/i.test(detail.statusMsg ?? ""))
    throw new NotFoundError(platform, "TikTok profile not found.");
  if (!detail.userInfo || !Object.keys(detail.userInfo).length) throw blocked();
  const info = profile.safeParse(detail.userInfo);
  const list = videos.safeParse(
    scope?.["webapp.user-post"]?.itemList ?? detail.itemList ?? detail.userInfo.itemList ?? [],
  );
  if (!info.success || !list.success)
    throw new SchemaDriftError(platform, "Unrecognized TikTok profile or video data.");
  const { user, stats, statsV2 } = info.data;
  const url = `https://www.tiktok.com/@${encodeURIComponent(user.uniqueId)}`;
  return {
    profile: {
      platform,
      handle: user.uniqueId,
      id: user.id,
      url,
      displayName: user.nickname,
      bio: user.signature,
      verified: user.verified,
      followers: statsV2?.followerCount ?? stats?.followerCount,
      totalPosts: statsV2?.videoCount ?? stats?.videoCount,
    },
    posts: list.data.slice(0, limit).map((item) => {
      const counts = { ...item.stats, ...item.statsV2 };
      return {
        id: item.id,
        url: `${url}/video/${encodeURIComponent(item.id)}`,
        title: item.desc,
        kind: "short",
        durationSec: item.video?.duration,
        publishedAt: item.createTime ? new Date(item.createTime * 1000).toISOString() : undefined,
        views: counts.playCount,
        likes: counts.diggCount,
        comments: counts.commentCount,
        shares: counts.shareCount,
      };
    }),
  };
}
