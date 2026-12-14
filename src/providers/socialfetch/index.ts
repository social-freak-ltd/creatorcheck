import { z } from "zod";
import { detectCreator } from "../../core/detect.js";
import {
  AuthError,
  CreatorCheckError,
  type CreatorSnapshot,
  type DoctorResult,
  NotFoundError,
  type Provider,
  type RunCtx,
  SchemaDriftError,
  type SupportInfo,
} from "../../core/provider.js";
import type { CreatorPlatform, PostSample } from "../../schema/audit.js";
import {
  InstagramMediaDataSchema,
  InstagramProfileDataSchema,
  MetaSchema,
  TiktokProfileDataSchema,
  TiktokVideosDataSchema,
  YoutubeChannelDataSchema,
  YoutubeShortsDataSchema,
  YoutubeVideosDataSchema,
  mapInstagramMedia,
  mapInstagramProfile,
  mapTiktokProfile,
  mapTiktokVideo,
  mapYoutubeProfile,
  mapYoutubeVideo,
} from "./map.js";

export const SOCIALFETCH_API_BASE = "https://api.socialfetch.dev";
export const CREATORCHECK_VERSION = "0.1.0";
export const USER_AGENT = `creatorcheck/${CREATORCHECK_VERSION} (+https://github.com/social-freak-ltd/creatorcheck)`;
export const SOCIALFETCH_KEY_URL =
  "https://www.socialfetch.dev/?utm_source=creatorcheck&utm_medium=cli&utm_campaign=api-key";

/** Hard cap on list pages per creator, so a bad cursor can never run up a bill. */
const MAX_PAGES = 5;

export interface SocialFetchProviderOptions {
  baseUrl?: string;
  /** Used when `ctx.apiKey` is not set. */
  apiKey?: string;
  /** Retries for a 503 or a network failure. Default 2. */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

const ErrorEnvelopeSchema = z
  .object({
    error: z
      .object({
        code: z.string().optional(),
        message: z.string().optional(),
        checkoutUrl: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

interface CallResult<T> {
  data: T;
}
export class SocialFetchProvider implements Provider {
  readonly id = "socialfetch" as const;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly retries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;

  constructor(options: SocialFetchProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? SOCIALFETCH_API_BASE).replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.retries = options.retries ?? 2;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => new Date());
  }

  supports(_platform: CreatorPlatform): SupportInfo {
    return {
      level: "yes",
      reason: "Hosted API; spends Social Fetch credits (about 2–4 per creator).",
    };
  }

  async fetchCreator(
    input: {
      platform: CreatorPlatform;
      handleOrUrl: string;
      limit: number;
      includeShorts?: boolean;
    },
    ctx: RunCtx,
  ): Promise<CreatorSnapshot> {
    const target = detectCreator(input.handleOrUrl, input.platform);
    const limit = Math.max(1, Math.min(50, Math.floor(input.limit) || 12));
    switch (target.platform) {
      case "youtube":
        return this.youtube(target, limit, input.includeShorts === true, ctx);
      case "tiktok":
        return this.tiktok(target, limit, ctx);
      case "instagram":
        return this.instagram(target, limit, ctx);
    }
  }

  async doctor(platform: CreatorPlatform, ctx: RunCtx): Promise<DoctorResult> {
    // An unauthenticated request is refused with 401 before any lookup, so it costs nothing.
    const fetchImpl = ctx.fetchImpl ?? fetch;
    const started = Date.now();
    try {
      const res = await fetchImpl(`${this.baseUrl}/v1/youtube/channel?handle=youtube`, {
        headers: { "user-agent": USER_AGENT, accept: "application/json" },
        signal: ctx.signal,
      });
      const latencyMs = Date.now() - started;
      const key = ctx.apiKey ?? this.apiKey;
      return {
        platform,
        reachable: res.status === 401 || res.ok,
        status: res.status,
        latencyMs,
        detail: key
          ? "api.socialfetch.dev reachable; SOCIALFETCH_API_KEY is set (not spent by doctor)."
          : `api.socialfetch.dev reachable; no SOCIALFETCH_API_KEY set (get one at ${SOCIALFETCH_KEY_URL}).`,
      };
    } catch (error) {
      return {
        platform,
        reachable: false,
        latencyMs: Date.now() - started,
        detail: `api.socialfetch.dev unreachable: ${(error as Error).message}`,
      };
    }
  }

  // ---- Platforms ----------------------------------------------------------------------------

  private async youtube(
    target: ReturnType<typeof detectCreator>,
    limit: number,
    includeShorts: boolean,
    ctx: RunCtx,
  ): Promise<CreatorSnapshot> {
    const lookup: Record<string, string> = target.channelId
      ? { channelId: target.channelId }
      : { handle: target.handle };
    const channel = await this.call(
      "youtube",
      "/v1/youtube/channel",
      lookup,
      YoutubeChannelDataSchema,
      ctx,
    );
    this.ensureFound("youtube", channel.data.lookupStatus, target.handle);
    const profile = mapYoutubeProfile(channel.data, { handle: target.handle, url: target.url });
    const listLookup: Record<string, string> = profile.id ? { channelId: profile.id } : lookup;
    const now = this.now();

    const posts: PostSample[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && posts.length < limit; page++) {
      const res = await this.call(
        "youtube",
        "/v1/youtube/channels/videos",
        { ...listLookup, sortBy: "latest", includeExtras: "true", ...(cursor ? { cursor } : {}) },
        YoutubeVideosDataSchema,
        ctx,
      );
      for (const v of res.data.videos ?? []) posts.push(mapYoutubeVideo(v, "long_form", now));
      cursor = res.data.page?.nextCursor ?? undefined;
      if (!cursor || res.data.page?.hasMore === false) break;
    }
    const longForm = posts.slice(0, limit);

    if (!includeShorts) return { profile, posts: longForm };

    const shorts = await this.call(
      "youtube",
      "/v1/youtube/channels/shorts",
      { ...listLookup, sortBy: "latest" },
      YoutubeShortsDataSchema,
      ctx,
    );
    const shortPosts = (shorts.data.shorts ?? []).map((v) => mapYoutubeVideo(v, "short", now));
    return { profile, posts: [...longForm, ...shortPosts.slice(0, limit)] };
  }

  private async tiktok(
    target: ReturnType<typeof detectCreator>,
    limit: number,
    ctx: RunCtx,
  ): Promise<CreatorSnapshot> {
    const handle = encodeURIComponent(target.handle);
    const prof = await this.call(
      "tiktok",
      `/v1/tiktok/profiles/${handle}`,
      {},
      TiktokProfileDataSchema,
      ctx,
    );
    this.ensureFound("tiktok", prof.data.lookupStatus, target.handle);
    const profile = mapTiktokProfile(prof.data, { handle: target.handle, url: target.url });
    const now = this.now();

    const posts: PostSample[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && posts.length < limit; page++) {
      const res = await this.call(
        "tiktok",
        `/v1/tiktok/profiles/${handle}/videos`,
        {
          sortBy: "latest",
          includePinned: "false",
          ...(profile.id ? { userId: profile.id } : {}),
          ...(cursor ? { cursor } : {}),
        },
        TiktokVideosDataSchema,
        ctx,
      );
      for (const v of res.data.videos ?? []) {
        if (v.pinned) continue;
        posts.push(mapTiktokVideo(v, profile.handle, now));
      }
      cursor = res.data.page?.nextCursor ?? undefined;
      if (!cursor || res.data.page?.hasMore === false) break;
    }
    return { profile, posts: posts.slice(0, limit) };
  }

  private async instagram(
    target: ReturnType<typeof detectCreator>,
    limit: number,
    ctx: RunCtx,
  ): Promise<CreatorSnapshot> {
    const handle = encodeURIComponent(target.handle);
    const prof = await this.call(
      "instagram",
      `/v2/instagram/profiles/${handle}`,
      {},
      InstagramProfileDataSchema,
      ctx,
    );
    this.ensureFound("instagram", prof.data.lookupStatus, target.handle);
    const profile = mapInstagramProfile(prof.data, { handle: target.handle, url: target.url });
    const now = this.now();

    // Reels carry play counts, which the scorer needs; photo posts have no views.
    const posts: PostSample[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES && posts.length < limit; page++) {
      const res = await this.call(
        "instagram",
        `/v2/instagram/profiles/${handle}/media`,
        { tab: "reels", ...(cursor ? { cursor } : {}) },
        InstagramMediaDataSchema,
        ctx,
      );
      for (const m of res.data.media ?? []) {
        if (m.isPinned) continue;
        posts.push(mapInstagramMedia(m, now));
      }
      cursor = res.data.page?.nextCursor ?? undefined;
      if (!cursor || res.data.page?.hasMore === false) break;
    }
    return { profile, posts: posts.slice(0, limit) };
  }

  // ---- HTTP ---------------------------------------------------------------------------------

  private ensureFound(platform: CreatorPlatform, status: string, handle: string): void {
    if (status === "not_found") {
      throw new NotFoundError(platform, `No ${platform} creator found for "${handle}".`);
    }
    if (status === "private") {
      throw new CreatorCheckError(
        "PRIVATE",
        `@${handle} is a private ${platform} account; its posts can't be audited.`,
        platform,
      );
    }
  }

  private async call<S extends z.ZodTypeAny>(
    platform: CreatorPlatform,
    path: string,
    query: Record<string, string>,
    schema: S,
    ctx: RunCtx,
  ): Promise<CallResult<z.infer<S>>> {
    const apiKey = ctx.apiKey ?? this.apiKey;
    if (!apiKey) {
      throw new AuthError(
        `The socialfetch provider needs SOCIALFETCH_API_KEY. Get a key at ${SOCIALFETCH_KEY_URL}`,
      );
    }
    const fetchImpl = ctx.fetchImpl ?? fetch;
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);

    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await fetchImpl(url.toString(), {
          method: "GET",
          headers: {
            "x-api-key": apiKey,
            "user-agent": USER_AGENT,
            accept: "application/json",
          },
          signal: ctx.signal,
        });
      } catch (error) {
        if (ctx.signal?.aborted) throw error;
        if (attempt < this.retries) {
          attempt++;
          await this.sleep(1000 * attempt);
          continue;
        }
        throw new CreatorCheckError(
          "NETWORK",
          `Could not reach Social Fetch: ${(error as Error).message}`,
          platform,
        );
      }

      const body: unknown = await res.json().catch(() => undefined);
      this.reportCredits(body, ctx);

      if (res.ok) {
        const envelope = body as { data?: unknown } | undefined;
        const parsed = schema.safeParse(envelope?.data);
        if (!parsed.success) {
          throw new SchemaDriftError(
            platform,
            `Unexpected Social Fetch response from ${path}: ${parsed.error.issues[0]?.message ?? "invalid shape"}`,
          );
        }
        return { data: parsed.data };
      }

      if (res.status === 503 && attempt < this.retries) {
        attempt++;
        await this.sleep(retryAfterMs(res) ?? 1000 * attempt);
        continue;
      }
      throw toError(platform, res.status, body);
    }
  }

  private reportCredits(body: unknown, ctx: RunCtx): void {
    if (!ctx.onCredits || !body || typeof body !== "object") return;
    const meta = MetaSchema.safeParse((body as { meta?: unknown }).meta);
    const credits = meta.success ? meta.data.creditsCharged : undefined;
    if (typeof credits === "number" && credits > 0) ctx.onCredits(credits);
  }
}

function retryAfterMs(res: Response): number | undefined {
  const header = res.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(seconds, 10) * 1000;
}

function toError(platform: CreatorPlatform, status: number, body: unknown): CreatorCheckError {
  const parsed = ErrorEnvelopeSchema.safeParse(body);
  const err = parsed.success ? parsed.data.error : undefined;
  const message = err?.message ?? `HTTP ${status}`;
  switch (status) {
    case 401:
    case 403:
      return new AuthError(`Social Fetch refused the API key: ${message}`);
    case 402:
      return new CreatorCheckError(
        "INSUFFICIENT_CREDITS",
        `Out of Social Fetch credits: ${message}${err?.checkoutUrl ? ` Top up: ${err.checkoutUrl}` : ""}`,
        platform,
      );
    case 404:
      return new NotFoundError(platform, message);
    case 400:
      return new CreatorCheckError(
        "BAD_REQUEST",
        `Social Fetch rejected the request: ${message}`,
        platform,
      );
    case 429:
      return new CreatorCheckError("RATE_LIMITED", `Social Fetch rate limit: ${message}`, platform);
    default:
      return new CreatorCheckError(
        "UPSTREAM_FAILED",
        `Social Fetch could not complete the lookup (HTTP ${status}): ${message}`,
        platform,
      );
  }
}

export function createSocialFetchProvider(options: SocialFetchProviderOptions = {}): Provider {
  return new SocialFetchProvider(options);
}
