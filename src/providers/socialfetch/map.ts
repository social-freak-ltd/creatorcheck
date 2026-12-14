import { z } from "zod";
import type { CreatorPlatform, CreatorProfile, PostSample } from "../../schema/audit.js";

/**
 * Response shapes of the public Social Fetch endpoints creatorcheck reads, from
 * https://api.socialfetch.dev (see the published openapi.json). Only the fields we use are
 * declared; everything is optional and unknown keys pass through, so additive API changes don't
 * break the CLI.
 */

const num = z.number().nonnegative().nullish();
const str = z.string().nullish();

export const MetaSchema = z
  .object({
    requestId: str,
    creditsCharged: z.number().nullish(),
    fetchedAt: str,
  })
  .passthrough();

export const PageSchema = z
  .object({
    nextCursor: str,
    hasMore: z.boolean().nullish(),
  })
  .passthrough();

export const LookupStatusSchema = z.enum(["found", "private", "not_found"]).or(z.string());

// --- YouTube: GET /v1/youtube/channel, /v1/youtube/channels/videos, /v1/youtube/channels/shorts

export const YoutubeChannelDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    channel: z
      .object({
        handle: str,
        displayName: str,
        bio: str,
        verified: z.boolean().nullish(),
        profileUrl: str,
        platformUserId: str,
      })
      .passthrough()
      .nullish(),
    metrics: z.object({ subscribers: num, videos: num, views: num }).passthrough().nullish(),
  })
  .passthrough();

const YoutubeVideoSchema = z
  .object({
    id: z.string(),
    url: str,
    title: str,
    viewCount: num,
    likeCount: num,
    commentCount: num,
    publishedAt: str,
    publishDate: str,
    publishedTimeText: str,
    durationSeconds: num,
    durationMs: num,
  })
  .passthrough();

export const YoutubeVideosDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    videos: z.array(YoutubeVideoSchema).nullish(),
    page: PageSchema.nullish(),
  })
  .passthrough();

export const YoutubeShortsDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    shorts: z.array(YoutubeVideoSchema).nullish(),
    page: PageSchema.nullish(),
  })
  .passthrough();

// --- TikTok: GET /v1/tiktok/profiles/{handle}, /v1/tiktok/profiles/{handle}/videos

export const TiktokProfileDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    profile: z
      .object({
        handle: str,
        displayName: str,
        bio: str,
        verified: z.boolean().nullish(),
        profileUrl: str,
        platformUserId: str,
        privateAccount: z.boolean().nullish(),
      })
      .passthrough()
      .nullish(),
    metrics: z.object({ followers: num, posts: num }).passthrough().nullish(),
  })
  .passthrough();

const TiktokVideoSchema = z
  .object({
    id: z.string(),
    caption: str,
    createdAt: str,
    url: str,
    durationMs: num,
    pinned: z.boolean().nullish(),
    stats: z.object({ views: num, likes: num, comments: num, shares: num }).passthrough().nullish(),
  })
  .passthrough();

export const TiktokVideosDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    videos: z.array(TiktokVideoSchema).nullish(),
    page: PageSchema.nullish(),
  })
  .passthrough();

// --- Instagram: GET /v2/instagram/profiles/{profile}, /v2/instagram/profiles/{profile}/media

export const InstagramProfileDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    profile: z
      .object({
        id: str,
        handle: str,
        displayName: str,
        bio: str,
        verified: z.boolean().nullish(),
        privateAccount: z.boolean().nullish(),
        profileUrl: str,
        metrics: z.object({ followers: num, posts: num }).passthrough().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const InstagramMediaSchema = z
  .object({
    id: z.string(),
    shortcode: str,
    url: str,
    kind: str,
    mediaType: str,
    caption: str,
    createdAt: str,
    durationSec: num,
    isPinned: z.boolean().nullish(),
    metrics: z
      .object({
        likeCount: num,
        commentCount: num,
        playCount: num,
        shareCount: num,
        likesHidden: z.boolean().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

export const InstagramMediaDataSchema = z
  .object({
    lookupStatus: LookupStatusSchema,
    media: z.array(InstagramMediaSchema).nullish(),
    page: PageSchema.nullish(),
  })
  .passthrough();

export type YoutubeChannelData = z.infer<typeof YoutubeChannelDataSchema>;
export type YoutubeVideo = z.infer<typeof YoutubeVideoSchema>;
export type TiktokProfileData = z.infer<typeof TiktokProfileDataSchema>;
export type TiktokVideo = z.infer<typeof TiktokVideoSchema>;
export type InstagramProfileData = z.infer<typeof InstagramProfileDataSchema>;
export type InstagramMedia = z.infer<typeof InstagramMediaSchema>;

// --- Helpers -----------------------------------------------------------------------------------

function int(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : undefined;
}

function text(value: string | null | undefined): string | undefined {
  const t = value?.trim();
  return t ? t : undefined;
}

function validUrl(value: string | null | undefined, fallback: string): string {
  if (value) {
    try {
      return new URL(value).toString();
    } catch {
      // fall through
    }
  }
  return fallback;
}

const UNIT_MS: Record<string, number> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
  year: 365 * 86_400_000,
};

/** Normalize an absolute date, a unix timestamp, or text like "3 weeks ago" to ISO 8601. */
export function normalizeDate(
  value: string | number | null | undefined,
  now: Date = new Date(),
): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number" || /^\d{9,13}$/.test(String(value))) {
    const n = Number(value);
    const ms = n < 1e12 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  const s = String(value).trim();
  const rel =
    /^(?:streamed\s+|premiered\s+)?(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec(
      s,
    );
  if (rel) {
    const unit = UNIT_MS[(rel[2] as string).toLowerCase()] as number;
    return new Date(now.getTime() - Number(rel[1]) * unit).toISOString();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

// --- Mappers -----------------------------------------------------------------------------------

export function mapYoutubeProfile(
  data: YoutubeChannelData,
  fallback: { handle: string; url: string },
): CreatorProfile {
  const ch = data.channel;
  const handle = (text(ch?.handle) ?? fallback.handle).replace(/^@/, "");
  return {
    platform: "youtube",
    handle,
    id: text(ch?.platformUserId),
    displayName: text(ch?.displayName),
    url: validUrl(ch?.profileUrl, fallback.url),
    followers: int(data.metrics?.subscribers),
    totalPosts: int(data.metrics?.videos),
    verified: ch?.verified ?? undefined,
    bio: text(ch?.bio),
  };
}

export function mapYoutubeVideo(
  video: YoutubeVideo,
  kind: "long_form" | "short",
  now?: Date,
): PostSample {
  const fallbackUrl =
    kind === "short"
      ? `https://www.youtube.com/shorts/${encodeURIComponent(video.id)}`
      : `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`;
  const durationSec =
    int(video.durationSeconds) ??
    (typeof video.durationMs === "number" ? video.durationMs / 1000 : undefined);
  return {
    id: video.id,
    url: validUrl(video.url, fallbackUrl),
    title: text(video.title),
    kind,
    publishedAt:
      normalizeDate(video.publishedAt, now) ??
      normalizeDate(video.publishDate, now) ??
      normalizeDate(video.publishedTimeText, now),
    durationSec,
    views: int(video.viewCount),
    likes: int(video.likeCount),
    comments: int(video.commentCount),
  };
}

export function mapTiktokProfile(
  data: TiktokProfileData,
  fallback: { handle: string; url: string },
): CreatorProfile {
  const p = data.profile;
  return {
    platform: "tiktok",
    handle: (text(p?.handle) ?? fallback.handle).replace(/^@/, ""),
    id: text(p?.platformUserId),
    displayName: text(p?.displayName),
    url: validUrl(p?.profileUrl, fallback.url),
    followers: int(data.metrics?.followers),
    totalPosts: int(data.metrics?.posts),
    verified: p?.verified ?? undefined,
    bio: text(p?.bio),
  };
}

export function mapTiktokVideo(video: TiktokVideo, handle: string, now?: Date): PostSample {
  return {
    id: video.id,
    url: validUrl(
      video.url,
      `https://www.tiktok.com/@${encodeURIComponent(handle)}/video/${encodeURIComponent(video.id)}`,
    ),
    title: text(video.caption),
    kind: "short",
    publishedAt: normalizeDate(video.createdAt, now),
    durationSec: typeof video.durationMs === "number" ? video.durationMs / 1000 : undefined,
    views: int(video.stats?.views),
    likes: int(video.stats?.likes),
    comments: int(video.stats?.comments),
    shares: int(video.stats?.shares),
  };
}

export function mapInstagramProfile(
  data: InstagramProfileData,
  fallback: { handle: string; url: string },
): CreatorProfile {
  const p = data.profile;
  return {
    platform: "instagram",
    handle: (text(p?.handle) ?? fallback.handle).replace(/^@/, ""),
    id: text(p?.id),
    displayName: text(p?.displayName),
    url: validUrl(p?.profileUrl, fallback.url),
    followers: int(p?.metrics?.followers),
    totalPosts: int(p?.metrics?.posts),
    verified: p?.verified ?? undefined,
    bio: text(p?.bio),
  };
}

export function mapInstagramMedia(media: InstagramMedia, now?: Date): PostSample {
  const code = text(media.shortcode) ?? media.id;
  const isReel = media.kind === "reel" || media.mediaType === "video";
  const m = media.metrics;
  return {
    id: media.id,
    url: validUrl(
      media.url,
      `https://www.instagram.com/${isReel ? "reel" : "p"}/${encodeURIComponent(code)}/`,
    ),
    title: text(media.caption)?.slice(0, 200),
    kind: isReel ? "reel" : "post",
    publishedAt: normalizeDate(media.createdAt, now),
    durationSec: typeof media.durationSec === "number" ? media.durationSec : undefined,
    views: int(m?.playCount),
    likes: m?.likesHidden ? undefined : int(m?.likeCount),
    comments: int(m?.commentCount),
    shares: int(m?.shareCount),
  };
}

export const PLATFORM_ENDPOINTS: Record<CreatorPlatform, { profile: string; posts: string[] }> = {
  youtube: {
    profile: "/v1/youtube/channel",
    posts: ["/v1/youtube/channels/videos", "/v1/youtube/channels/shorts"],
  },
  tiktok: {
    profile: "/v1/tiktok/profiles/{handle}",
    posts: ["/v1/tiktok/profiles/{handle}/videos"],
  },
  instagram: {
    profile: "/v2/instagram/profiles/{profile}",
    posts: ["/v2/instagram/profiles/{profile}/media"],
  },
};
