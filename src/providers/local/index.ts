import {
  BlockedError,
  NotFoundError,
  type Provider,
  type RunCtx,
  type SupportInfo,
} from "../../core/provider.js";
import type { CreatorPlatform } from "../../schema/audit.js";
import * as instagram from "./instagram.js";
import * as tiktok from "./tiktok.js";
import * as youtube from "./youtube.js";

const providers = { youtube, tiktok, instagram };
const support: Record<CreatorPlatform, SupportInfo> = {
  youtube: {
    level: "yes",
    reason:
      "Public channel videos usually work locally. Consent or bot checks can interrupt access.",
  },
  tiktok: {
    level: "limited",
    reason:
      "TikTok frequently challenges datacenter IPs and repeated requests, sometimes after only a few profiles.",
  },
  instagram: {
    level: "limited",
    reason:
      "Instagram often requires login after 3–10 public profiles on a home IP, sometimes sooner.",
  },
};

export interface LocalRequest {
  handle: string;
  limit: number;
  includeShorts: boolean;
  signal?: AbortSignal;
  read: (url: string) => Promise<string>;
}

function parseHandle(platform: CreatorPlatform, input: string) {
  let handle = input.trim();
  if (/^https?:\/\//i.test(handle)) {
    const url = new URL(handle);
    if (!["www.", "", "m."].some((prefix) => url.hostname === `${prefix}${platform}.com`)) {
      throw new TypeError(`Expected a ${platform} profile URL.`);
    }
    const [, first, second] = url.pathname.split("/");
    handle = decodeURIComponent(
      (platform === "youtube" && first === "channel" ? second : first) ?? "",
    );
  }
  handle = handle.replace(/^@/, "");
  if (!/^[\p{L}\p{N}\p{M}_.\-·]+$/u.test(handle) || /^\.+$/.test(handle)) {
    throw new TypeError(`Invalid ${platform} handle.`);
  }
  return handle;
}

async function readPage(
  platform: CreatorPlatform,
  url: string,
  ctx: RunCtx,
  onStatus?: (status: number) => void,
) {
  const timeout = AbortSignal.timeout(15000);
  const response = await (ctx.fetchImpl ?? fetch)(url, {
    redirect: "manual",
    headers: { "Accept-Language": "en-US,en;q=0.9" },
    signal: ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout,
  });
  const { status } = response;
  onStatus?.(status);
  const destination = response.headers.get("location") ?? response.url;
  const wall =
    /consent\.|\/(?:accounts\/login|login|challenge|checkpoint|sorry|captcha)(?:[/?#]|$)/i.test(
      destination,
    );
  if (wall || !response.ok) {
    await response.body?.cancel();
    if (wall || [401, 403, 429].includes(status)) {
      throw new BlockedError({
        platform,
        status,
        message: `${platform} blocked public access (HTTP ${status}${wall ? ", login or verification required" : ""}). ${support[platform].reason}`,
      });
    }
    if (status === 404) throw new NotFoundError(platform, `${platform} page not found.`);
    throw new Error(`${platform} returned HTTP ${status}.`);
  }
  return response.text();
}

export function createLocalProvider(): Provider {
  return {
    id: "local",
    supports: (platform) => ({ ...support[platform] }),
    async fetchCreator({ platform, handleOrUrl, limit, includeShorts }, ctx) {
      return providers[platform].fetchCreator({
        handle: parseHandle(platform, handleOrUrl),
        limit: Math.max(0, Math.floor(limit)),
        includeShorts: includeShorts ?? false,
        signal: ctx.signal,
        read: (url) => readPage(platform, url, ctx),
      });
    },
    async doctor(platform, ctx) {
      const start = performance.now();
      let status: number | undefined;
      let reachable = false;
      let detail: string;
      try {
        const provider = providers[platform];
        await provider.fetchCreator({
          handle: provider.doctorHandle,
          limit: 0,
          includeShorts: false,
          signal: ctx.signal,
          read: (url) =>
            readPage(platform, url, ctx, (code) => {
              status = code;
            }),
        });
        reachable = true;
        detail = `Public ${platform} profile parsed successfully. ${support[platform].reason}`;
      } catch (error) {
        ctx.signal?.throwIfAborted();
        detail = error instanceof Error ? error.message : "Profile check failed.";
      }
      return {
        platform,
        reachable,
        status,
        latencyMs: Math.round(performance.now() - start),
        detail,
      };
    },
  };
}
