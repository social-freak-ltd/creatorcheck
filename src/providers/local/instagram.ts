import { z } from "zod";
import {
  BlockedError,
  type CreatorSnapshot,
  NotFoundError,
  SchemaDriftError,
} from "../../core/provider.js";
import type { LocalRequest } from "./index.js";

export const doctorHandle = "instagram";
const platform = "instagram";
const count = z.number().int().nonnegative();
const counter = z.object({ count }).nullish();
const media = z.object({
  id: z.string().optional(),
  shortcode: z.string().min(1),
  product_type: z.string().nullish(),
  taken_at_timestamp: count.nullish(),
  video_view_count: count.nullish(),
  video_play_count: count.nullish(),
  edge_media_to_caption: z
    .object({ edges: z.array(z.object({ node: z.object({ text: z.string() }) })) })
    .nullish(),
  edge_liked_by: counter,
  edge_media_preview_like: counter,
  edge_media_to_comment: counter,
});
const profile = z.object({
  id: z.string().optional(),
  username: z.string().min(1),
  full_name: z.string().nullish(),
  biography: z.string().nullish(),
  is_verified: z.boolean().optional(),
  edge_followed_by: counter,
  edge_owner_to_timeline_media: z
    .object({ count: count.optional(), edges: z.array(z.object({ node: media })).optional() })
    .nullish(),
});

const userData = z.object({ user: z.unknown() });
const response = z.object({
  status: z.string().optional(),
  message: z.string().optional(),
  entry_data: z
    .object({ ProfilePage: z.array(z.object({ graphql: userData.optional() })).optional() })
    .optional(),
  data: userData.nullish(),
});

function blocked() {
  return new BlockedError({
    platform,
    status: 200,
    message:
      "Instagram requires login or verification. Public access may stop after only a few profiles.",
  });
}

function meta(body: string, key: string) {
  for (const tag of body.matchAll(/<meta\b[^>]*>/gi)) {
    if (tag[0].match(/(?:property|name)=["']([^"']+)["']/i)?.[1] !== key) continue;
    return tag[0]
      .match(/content=(["'])(.*?)\1/i)?.[2]
      ?.replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, decimal) => {
        const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
        return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      })
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&");
  }
}

function metric(description: string, label: string) {
  const match = description.match(new RegExp(`([\\d,.]+)([KMB]?)\\s+${label}\\b`, "i"));
  if (!match?.[1]) return;
  const multiplier = { K: 1e3, M: 1e6, B: 1e9 }[match[2]?.toUpperCase() ?? ""] ?? 1;
  const value = Math.round(Number(match[1].replaceAll(",", "")) * multiplier);
  return Number.isSafeInteger(value) ? value : undefined;
}

function fromMetadata(body: string, handle: string, url: string): CreatorSnapshot {
  const description = meta(body, "og:description") ?? meta(body, "description") ?? "";
  const title = meta(body, "og:title");
  const followers = metric(description, "Followers?");
  const totalPosts = metric(description, "Posts?");
  if (followers === undefined && totalPosts === undefined) {
    if (/page isn.t available|page not found/i.test(body))
      throw new NotFoundError(platform, "Instagram profile not found.");
    throw new SchemaDriftError(platform, "Missing Instagram profile metadata.");
  }
  const displayName = title?.split(/\s*\(@/)[0]?.trim();
  return { profile: { platform, handle, url, displayName, followers, totalPosts }, posts: [] };
}

export async function fetchCreator({
  handle,
  limit,
  read,
}: LocalRequest): Promise<CreatorSnapshot> {
  const url = `https://www.instagram.com/${encodeURIComponent(handle)}/`;
  const body = await read(url);
  if (
    !body.trim() ||
    /(?:login_required|challenge_required|checkpoint_required|please wait a few minutes|<form[^>]*\/accounts\/login|<title[^>]*>[^<]*(?:log in|login|challenge|captcha))/i.test(
      body,
    )
  )
    throw blocked();
  // A public profile can expose only Open Graph counts. Never retry for hidden media.
  const shared = body.match(/window\._sharedData\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/)?.[1];
  if (!shared && !body.trimStart().startsWith("{")) return fromMetadata(body, handle, url);
  let payload: z.infer<typeof response>;
  try {
    payload = response.parse(JSON.parse(shared ?? body));
  } catch {
    throw new SchemaDriftError(platform, "Instagram returned an unrecognized profile response.");
  }
  if (
    payload?.status === "fail" &&
    /login|challenge|rate limit|require|feedback/i.test(payload.message ?? "")
  )
    throw blocked();
  const data = payload?.entry_data?.ProfilePage?.[0]?.graphql ?? payload?.data;
  if (data?.user === null || payload?.message === "User not found")
    throw new NotFoundError(platform, "Instagram profile not found.");
  const parsed = profile.safeParse(data?.user);
  if (!parsed.success && shared) return fromMetadata(body, handle, url);
  if (!parsed.success)
    throw new SchemaDriftError(platform, "Unrecognized Instagram profile or media data.");
  const user = parsed.data;
  const timeline = user.edge_owner_to_timeline_media;
  return {
    profile: {
      platform,
      handle: user.username,
      id: user.id,
      url: `https://www.instagram.com/${encodeURIComponent(user.username)}/`,
      displayName: user.full_name ?? undefined,
      bio: user.biography ?? undefined,
      verified: user.is_verified,
      followers: user.edge_followed_by?.count,
      totalPosts: timeline?.count,
    },
    posts: (timeline?.edges ?? []).slice(0, limit).map(({ node }) => {
      const reel = node.product_type === "clips";
      return {
        id: node.id ?? node.shortcode,
        url: `https://www.instagram.com/${reel ? "reel" : "p"}/${encodeURIComponent(node.shortcode)}/`,
        kind: reel ? "reel" : "post",
        title: node.edge_media_to_caption?.edges[0]?.node.text,
        publishedAt: node.taken_at_timestamp
          ? new Date(node.taken_at_timestamp * 1000).toISOString()
          : undefined,
        likes: node.edge_liked_by?.count ?? node.edge_media_preview_like?.count,
        comments: node.edge_media_to_comment?.count,
        views: node.video_view_count ?? node.video_play_count ?? undefined,
      };
    }),
  };
}
