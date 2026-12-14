import { type CreatorPlatform, CreatorPlatformSchema } from "../schema/audit.js";
import { CreatorCheckError } from "./provider.js";

export interface DetectedCreator {
  platform: CreatorPlatform;
  /** Handle without a leading `@`. For a YouTube channel id this is the id. */
  handle: string;
  /** YouTube channel id (`UC…`) when the input named one. */
  channelId?: string;
  /** Canonical profile URL. */
  url: string;
}

const HANDLE_RE = /^[A-Za-z0-9._-]{1,100}$/;
const YT_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const INSTAGRAM_RESERVED = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "stories",
  "explore",
  "accounts",
  "direct",
  "about",
  "legal",
]);

export function profileUrl(platform: CreatorPlatform, handle: string, channelId?: string): string {
  switch (platform) {
    case "youtube":
      return channelId
        ? `https://www.youtube.com/channel/${channelId}`
        : `https://www.youtube.com/@${encodeURIComponent(handle)}`;
    case "tiktok":
      return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
    case "instagram":
      return `https://www.instagram.com/${encodeURIComponent(handle)}/`;
  }
}

function invalid(input: string, why: string): CreatorCheckError {
  return new CreatorCheckError("INVALID_INPUT", `Can't read "${input}" as a creator: ${why}`);
}

function hostPlatform(host: string): CreatorPlatform | undefined {
  const h = host.toLowerCase().replace(/^(www|m|mobile|vm|vt)\./, "");
  if (h === "youtube.com" || h === "youtu.be" || h === "music.youtube.com") return "youtube";
  if (h === "tiktok.com") return "tiktok";
  if (h === "instagram.com" || h === "instagr.am") return "instagram";
  return undefined;
}

function cleanHandle(raw: string): string {
  return decodeURIComponent(raw).replace(/^@/, "").trim();
}

function fromUrl(input: string, url: URL, hint?: CreatorPlatform): DetectedCreator {
  const platform = hostPlatform(url.hostname);
  if (!platform) throw invalid(input, `${url.hostname} is not YouTube, TikTok or Instagram.`);
  if (hint && hint !== platform) {
    throw invalid(input, `the URL is a ${platform} link but --platform is ${hint}.`);
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const [first, second] = parts;

  if (platform === "youtube") {
    if (
      url.hostname.toLowerCase().endsWith("youtu.be") ||
      first === "watch" ||
      first === "shorts"
    ) {
      throw invalid(input, "that is a video link; pass the channel URL or @handle instead.");
    }
    if (first?.startsWith("@")) {
      const handle = cleanHandle(first);
      if (!HANDLE_RE.test(handle)) throw invalid(input, "the YouTube handle looks malformed.");
      return { platform, handle, url: profileUrl(platform, handle) };
    }
    if (first === "channel" && second && YT_CHANNEL_ID_RE.test(second)) {
      return { platform, handle: second, channelId: second, url: profileUrl(platform, "", second) };
    }
    if ((first === "c" || first === "user") && second) {
      const handle = cleanHandle(second);
      if (!HANDLE_RE.test(handle))
        throw invalid(input, "the YouTube channel name looks malformed.");
      return { platform, handle, url: `https://www.youtube.com/${first}/${handle}` };
    }
    throw invalid(input, "expected youtube.com/@handle or youtube.com/channel/UC….");
  }

  if (platform === "tiktok") {
    if (!first?.startsWith("@")) throw invalid(input, "expected tiktok.com/@handle.");
    const handle = cleanHandle(first);
    if (!HANDLE_RE.test(handle)) throw invalid(input, "the TikTok handle looks malformed.");
    return { platform, handle, url: profileUrl(platform, handle) };
  }

  if (!first || INSTAGRAM_RESERVED.has(first.toLowerCase())) {
    throw invalid(input, "that is a post or page link; pass the profile URL or @handle instead.");
  }
  const handle = cleanHandle(first);
  if (!HANDLE_RE.test(handle)) throw invalid(input, "the Instagram handle looks malformed.");
  return { platform, handle, url: profileUrl(platform, handle) };
}

/**
 * Detect platform and handle from a YouTube/TikTok/Instagram URL, a YouTube channel id, or an
 * `@handle`. A bare handle uses `platformHint`, or YouTube when there is none.
 */
export function detectCreator(input: string, platformHint?: CreatorPlatform): DetectedCreator {
  const raw = input.trim();
  if (!raw) throw invalid(input, "it is empty.");
  if (platformHint !== undefined && !CreatorPlatformSchema.safeParse(platformHint).success) {
    throw invalid(input, `unknown platform "${platformHint}".`);
  }

  const looksLikeUrl =
    /^https?:\/\//i.test(raw) || /^(www\.|m\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(raw);
  if (looksLikeUrl) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      throw invalid(input, "the URL could not be parsed.");
    }
    return fromUrl(input, url, platformHint);
  }

  if (YT_CHANNEL_ID_RE.test(raw) && (platformHint === undefined || platformHint === "youtube")) {
    return {
      platform: "youtube",
      handle: raw,
      channelId: raw,
      url: profileUrl("youtube", "", raw),
    };
  }

  const handle = raw.replace(/^@/, "");
  if (!HANDLE_RE.test(handle))
    throw invalid(input, "handles use letters, digits, '.', '_' or '-'.");
  const platform = platformHint ?? "youtube";
  return { platform, handle, url: profileUrl(platform, handle) };
}
