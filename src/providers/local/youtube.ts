import { setTimeout as pause } from "node:timers/promises";
import {
  BlockedError,
  type CreatorSnapshot,
  NotFoundError,
  SchemaDriftError,
} from "../../core/provider.js";
import type { PostSample } from "../../schema/audit.js";
import type { LocalRequest } from "./index.js";

export const doctorHandle = "YouTube";
const platform = "youtube";
const origin = "https://www.youtube.com";
const watchLimit = 3;

type Row = Record<string, unknown>;
function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

// Only descend into the relevant section (e.g. the selected tab, never recommendations).
function* fields(value: unknown, key: string): Generator<unknown> {
  if (!value || typeof value !== "object") return;
  for (const [name, child] of Object.entries(value)) {
    if (name === key) yield child;
    else yield* fields(child, key);
  }
}

function first(value: unknown, key: string) {
  return fields(value, key).next().value as unknown;
}

function text(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  const { simpleText, content, runs } = row(value);
  if (typeof simpleText === "string") return simpleText;
  if (typeof content === "string") return content;
  if (Array.isArray(runs)) return runs.map((run) => row(run).text).join("");
}

function count(label?: string, exact = false) {
  if (!label) return;
  if (/^no (views|comments|likes)\b/i.test(label)) return 0;
  const match = label.match(/(\d[\d,]*(?:\.\d+)?)\s*([KMB])?\b/i);
  if (!match?.[1] || (exact && match[2])) return;
  const multiplier = { K: 1e3, M: 1e6, B: 1e9 }[match[2]?.toUpperCase() ?? ""] ?? 1;
  const result = Math.round(Number(match[1].replaceAll(",", "")) * multiplier);
  return Number.isSafeInteger(result) ? result : undefined;
}

function initialData(html: string) {
  if (
    /<title[^>]*>[^<]*(?:before you continue|consent|captcha|unusual traffic)|<form[^>]*(?:consent\.|recaptcha)|sign in to confirm you(?:’|&#39;|'|\\u2019)re not a bot|our systems have detected unusual traffic/i.test(
      html,
    )
  ) {
    throw new BlockedError({
      platform,
      status: 200,
      message: "YouTube requires consent or bot verification.",
    });
  }
  const json = html.match(
    /(?:\bytInitialData\b|window\[['"]ytInitialData['"]\])\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/i,
  )?.[1];
  if (json) {
    try {
      return row(JSON.parse(json));
    } catch {
      /* handled below */
    }
  }
  throw new SchemaDriftError(platform, "Missing or invalid YouTube ytInitialData.");
}

function metadataLabels(value: unknown) {
  return [...fields(value, "metadataParts")].flatMap((parts) =>
    Array.isArray(parts) ? parts.map((part) => text(row(part).text) ?? "") : [],
  );
}

function parseVideo(item: Row): PostSample | undefined {
  const id = text(item.videoId) ?? text(item.contentId) ?? text(first(item, "videoId"));
  if (!id || (item.contentType && item.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO")) return;
  const labels = metadataLabels(item.metadata);
  const length =
    text(item.lengthText) ??
    text(row(first(item, "thumbnailOverlayTimeStatusRenderer")).text) ??
    text(first(item, "badgeText")) ??
    text(row(first(item, "thumbnailBadgeViewModel")).text);
  const durationSec =
    length && /^\d+(?::\d{2}){1,2}$/.test(length)
      ? length.split(":").reduce((sum, n) => sum * 60 + Number(n), 0)
      : undefined;
  const short =
    (durationSec !== undefined && durationSec <= 60) ||
    [...fields(item, "url")].some((url) => typeof url === "string" && url.includes("/shorts/")) ||
    Boolean(item.overlayMetadata);
  const views =
    text(item.viewCountText) ??
    text(item.shortViewCountText) ??
    text(row(item.overlayMetadata).secondaryText) ??
    labels.find((label) => /\bviews?\b/i.test(label));
  return {
    id,
    url: short
      ? `${origin}/shorts/${encodeURIComponent(id)}`
      : `${origin}/watch?v=${encodeURIComponent(id)}`,
    kind: short ? "short" : "long_form",
    title:
      text(item.title) ??
      text(first(item.metadata, "title")) ??
      text(row(item.overlayMetadata).primaryText),
    durationSec,
    views: count(views),
    publishedAt: text(item.publishedTimeText) ?? labels.find((label) => /\bago\b/i.test(label)),
  };
}

function recentVideos(contents: unknown, request: LocalRequest) {
  const tabs = [...fields(contents, "tabRenderer")].map(row);
  const tab =
    tabs.find((tab) => tab.selected === true) ?? tabs.find((tab) => tab.title === "Videos");
  const grid = row(first(tab?.content ?? (tabs.length ? undefined : contents), "richGridRenderer"));
  if (!Array.isArray(grid.contents))
    throw new SchemaDriftError(platform, "Missing YouTube videos grid in ytInitialData.");
  const posts: PostSample[] = [];
  const seen = new Set<string>();
  for (const entry of grid.contents) {
    const item = row(row(row(entry).richItemRenderer).content ?? entry);
    const renderer = item.videoRenderer ?? item.lockupViewModel ?? item.shortsLockupViewModel;
    if (!renderer) continue;
    const post = parseVideo(row(renderer));
    if (!post || seen.has(post.id)) continue;
    seen.add(post.id);
    if (post.kind !== "short" || request.includeShorts) posts.push(post);
    if (posts.length >= request.limit) break;
  }
  if (grid.contents.length && !seen.size)
    throw new SchemaDriftError(platform, "Unrecognized YouTube video renderers.");
  return posts.slice(0, request.limit);
}

function exactCount(value: unknown) {
  for (const key of ["accessibilityText", "label", "title", "defaultText", "content"]) {
    for (const label of fields(value, key)) {
      const result = count(text(label), true);
      if (result !== undefined) return result;
    }
  }
  return count(text(value), true);
}

async function enrich(post: PostSample, request: LocalRequest) {
  await pause(1000, undefined, { signal: request.signal });
  try {
    const data = initialData(await request.read(post.url));
    const primary = first(data.contents, "videoPrimaryInfoRenderer");
    const likeButton =
      first(primary, "likeButtonViewModel") ??
      first(primary, "likeButton") ??
      [...fields(primary, "toggleButtonRenderer")].find(
        (button) => row(row(button).defaultIcon).iconType === "LIKE",
      );
    const comments =
      first(data.contents, "commentsEntryPointHeaderRenderer") ??
      first(data.contents, "commentsHeaderRenderer");
    post.likes = exactCount(likeButton);
    post.comments = exactCount(row(comments).commentCount ?? row(comments).countText);
  } catch (error) {
    request.signal?.throwIfAborted();
    // Removed videos and missing optional watch metadata don't invalidate the channel sample.
    if (!(error instanceof NotFoundError || error instanceof SchemaDriftError)) throw error;
  }
}

export async function fetchCreator(request: LocalRequest): Promise<CreatorSnapshot> {
  const { handle } = request;
  const url = `${origin}/${/^UC[\w-]{22}$/.test(handle) ? "channel/" : "@"}${encodeURIComponent(handle)}`;
  const data = initialData(await request.read(`${url}/videos`));
  const metadata = row(row(data.metadata).channelMetadataRenderer);
  const header = row(row(data.header).c4TabbedHeaderRenderer);
  const displayName = text(metadata.title) ?? text(header.title);
  const id = text(metadata.externalId) ?? text(header.channelId);
  if (!displayName || !id)
    throw new SchemaDriftError(platform, "Missing YouTube channel identity in ytInitialData.");
  const labels = metadataLabels(data.header);
  const followers = count(
    text(header.subscriberCountText) ?? labels.find((label) => /\bsubscribers?\b/i.test(label)),
  );
  const totalPosts = count(
    text(header.videosCountText) ?? labels.find((label) => /\bvideos?\b/i.test(label)),
  );
  const posts = recentVideos(data.contents, request);
  for (const post of posts.filter((post) => post.kind === "long_form").slice(0, watchLimit))
    await enrich(post, request);
  return {
    profile: {
      platform,
      id,
      handle,
      displayName,
      url,
      followers,
      totalPosts,
      bio: text(metadata.description),
    },
    posts,
  };
}
