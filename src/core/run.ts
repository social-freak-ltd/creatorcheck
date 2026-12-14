import { createSocialFetchProvider } from "../providers/socialfetch/index.js";
import {
  type AuditReport,
  AuditReportSchema,
  type CreatorPlatform,
  type ProviderId,
} from "../schema/audit.js";
import { type DetectedCreator, detectCreator } from "./detect.js";
import { Governor, platformKey } from "./governor.js";
import type { HintEmitter } from "./hints.js";
import { loadLocalProvider } from "./load-local.js";
import {
  BlockedError,
  CreatorCheckError,
  type CreatorSnapshot,
  NeedsCloudError,
  type Provider,
  type RunCtx,
  SchemaDriftError,
} from "./provider.js";
import {
  CPM_FAIL_USD,
  CPM_WARN_USD,
  DEFAULT_TARGET_CPM_USD,
  VERDICT_RANK,
  fairPriceMaxUsd,
  impliedCpmUsd,
  scoreCreator,
} from "./scorer.js";

export const DEFAULT_LIMIT = 12;
export const MAX_LIMIT = 50;

export type ProviderChoice = ProviderId;
export type FallbackChoice = "socialfetch" | "none";

export interface AuditOptions {
  /** Platform for a bare `@handle`. URLs carry their own platform. */
  platform?: CreatorPlatform;
  /** Recent posts to sample. Default 12, max 50. */
  limit?: number;
  includeShorts?: boolean;
  quoteUsd?: number;
  targetCpmUsd?: number;
  /**
   * Where data comes from. Default `local` (free, no key). `socialfetch` spends Social Fetch
   * credits and is only ever used when chosen here or as `fallback`.
   */
  provider?: ProviderChoice;
  /** Retry with Social Fetch when local is blocked or can't fetch. Default `none`. */
  fallback?: FallbackChoice;
  /** Social Fetch API key. Read from `env.SOCIALFETCH_API_KEY` only once Social Fetch is chosen. */
  apiKey?: string;
  proxyUrl?: string;
  verbose?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onCredits?: (credits: number) => void;
  /** Called when a run moves from local to Social Fetch. */
  onFallback?: (info: { platform: CreatorPlatform; reason: string }) => void;
  /** Override providers (tests, embedding). `local: null` means no local provider. */
  providers?: { local?: Provider | null; socialfetch?: Provider };
  governor?: Governor;
  hints?: HintEmitter;
  env?: Record<string, string | undefined>;
  now?: Date;
}

export interface AuditInput {
  input: string;
  platform?: CreatorPlatform;
  quoteUsd?: number;
}

export interface AuditOutcome {
  input: string;
  platform?: CreatorPlatform;
  report?: AuditReport;
  error?: { code: string; message: string };
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
}

/** Build the report from a snapshot. Pure apart from `fetchedAt`. */
export function buildReport(
  snapshot: CreatorSnapshot,
  provider: ProviderId,
  options: Pick<AuditOptions, "quoteUsd" | "targetCpmUsd" | "includeShorts" | "now"> = {},
): AuditReport {
  const scored = scoreCreator(snapshot, {
    quoteUsd: options.quoteUsd,
    targetCpmUsd: options.targetCpmUsd,
    includeShorts: options.includeShorts,
    now: options.now,
  });
  const candidate = {
    profile: snapshot.profile,
    verdict: scored.verdict,
    score: scored.score,
    metrics: scored.metrics,
    flags: scored.flags,
    posts: snapshot.posts,
    ...(options.quoteUsd !== undefined ? { quoteUsd: options.quoteUsd } : {}),
    source: {
      provider,
      fetchedAt: (options.now ?? new Date()).toISOString(),
      schemaVersion: 1 as const,
    },
  };
  const parsed = AuditReportSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SchemaDriftError(
      snapshot.profile.platform,
      `The ${provider} provider returned data creatorcheck can't read (${issue?.path.join(".") ?? "?"}: ${issue?.message ?? "invalid"}).`,
    );
  }
  return parsed.data;
}

class Runner {
  private localPromise: Promise<Provider | undefined> | undefined;
  private socialfetch: Provider | undefined;
  readonly governor: Governor;

  constructor(private readonly options: AuditOptions) {
    this.governor = options.governor ?? new Governor();
  }

  private env(): Record<string, string | undefined> {
    return this.options.env ?? process.env;
  }

  private local(): Promise<Provider | undefined> {
    if (!this.localPromise) {
      const override = this.options.providers?.local;
      this.localPromise =
        override === null
          ? Promise.resolve(undefined)
          : override
            ? Promise.resolve(override)
            : loadLocalProvider();
    }
    return this.localPromise;
  }

  private cloud(): Provider {
    if (!this.socialfetch) {
      this.socialfetch = this.options.providers?.socialfetch ?? createSocialFetchProvider();
    }
    return this.socialfetch;
  }

  private ctx(forCloud: boolean): RunCtx {
    const o = this.options;
    return {
      signal: o.signal,
      proxyUrl: o.proxyUrl,
      verbose: o.verbose,
      fetchImpl: o.fetchImpl,
      // The key is only handed over when Social Fetch was explicitly chosen (spend rule).
      apiKey: forCloud ? (o.apiKey ?? this.env().SOCIALFETCH_API_KEY) : undefined,
      onCredits: forCloud ? o.onCredits : undefined,
    };
  }

  async audit(item: AuditInput): Promise<AuditReport> {
    const o = this.options;
    const target = detectCreator(item.input, item.platform ?? o.platform);
    const quoteUsd = item.quoteUsd ?? o.quoteUsd;
    const snapshot = await this.fetch(target, item.input);
    return buildReport(snapshot.snapshot, snapshot.provider, {
      quoteUsd,
      targetCpmUsd: o.targetCpmUsd,
      includeShorts: o.includeShorts,
      now: o.now,
    });
  }

  private async fetch(
    target: DetectedCreator,
    rawInput: string,
  ): Promise<{ snapshot: CreatorSnapshot; provider: ProviderId }> {
    const o = this.options;
    const request = {
      platform: target.platform,
      handleOrUrl: rawInput.trim().match(/^https?:\/\//i)
        ? rawInput.trim()
        : (target.channelId ?? `@${target.handle}`),
      limit: clampLimit(o.limit),
      includeShorts: o.includeShorts === true,
    };

    if (o.provider === "socialfetch") {
      return {
        snapshot: await this.cloud().fetchCreator(request, this.ctx(true)),
        provider: "socialfetch",
      };
    }

    const fallback = o.fallback === "socialfetch";
    try {
      const local = await this.local();
      if (!local) {
        throw new CreatorCheckError(
          "LOCAL_UNAVAILABLE",
          "This build of creatorcheck has no local provider. Use --provider socialfetch.",
          target.platform,
        );
      }
      const support = local.supports(target.platform);
      if (support.level === "cloud-only")
        throw new NeedsCloudError(target.platform, support.reason);
      const snapshot = await this.governor.run(platformKey(target.platform), () =>
        local.fetchCreator(request, this.ctx(false)),
      );
      return { snapshot, provider: "local" };
    } catch (error) {
      const recoverable =
        error instanceof BlockedError ||
        error instanceof NeedsCloudError ||
        (error instanceof CreatorCheckError && error.code === "LOCAL_UNAVAILABLE");
      if (!recoverable || !fallback) {
        o.hints?.maybeShow(error);
        throw error;
      }
      o.onFallback?.({ platform: target.platform, reason: (error as Error).message });
      return {
        snapshot: await this.cloud().fetchCreator(request, this.ctx(true)),
        provider: "socialfetch",
      };
    }
  }
}

function toOutcome(item: AuditInput, error: unknown): AuditOutcome {
  const code = error instanceof CreatorCheckError ? error.code : "ERROR";
  const message = error instanceof Error ? error.message : String(error);
  let platform = item.platform;
  if (error instanceof CreatorCheckError && error.platform) platform = error.platform;
  return { input: item.input, ...(platform ? { platform } : {}), error: { code, message } };
}

/** Audit one creator. Throws `CreatorCheckError` subclasses on failure. */
export async function auditCreator(
  input: string,
  options: AuditOptions = {},
): Promise<AuditReport> {
  return new Runner(options).audit({ input });
}

/**
 * Audit many creators one at a time, politely: local requests to one site are spaced out, and once
 * a site blocks this machine no further local request goes to it in this run.
 */
export async function auditMany(
  items: ReadonlyArray<string | AuditInput>,
  options: AuditOptions = {},
): Promise<AuditOutcome[]> {
  const runner = new Runner(options);
  const outcomes: AuditOutcome[] = [];
  for (const raw of items) {
    const item: AuditInput = typeof raw === "string" ? { input: raw } : raw;
    if (options.signal?.aborted) {
      outcomes.push(toOutcome(item, new CreatorCheckError("ABORTED", "Run was cancelled.")));
      continue;
    }
    try {
      const report = await runner.audit(item);
      outcomes.push({ input: item.input, platform: report.profile.platform, report });
    } catch (error) {
      outcomes.push(toOutcome(item, error));
    }
  }
  return outcomes;
}

/** Best first: green, yellow, red, insufficient data, then failures; higher score first within. */
export function rankOutcomes(outcomes: readonly AuditOutcome[]): AuditOutcome[] {
  return [...outcomes].sort((a, b) => {
    if (a.report && !b.report) return -1;
    if (!a.report && b.report) return 1;
    if (!a.report || !b.report) return 0;
    const v = VERDICT_RANK[a.report.verdict] - VERDICT_RANK[b.report.verdict];
    if (v !== 0) return v;
    if (b.report.score !== a.report.score) return b.report.score - a.report.score;
    return (b.report.metrics.medianViews ?? 0) - (a.report.metrics.medianViews ?? 0);
  });
}

/** Audit 2–10 creators and rank them side by side. */
export async function compareCreators(
  items: ReadonlyArray<string | AuditInput>,
  options: AuditOptions = {},
): Promise<AuditOutcome[]> {
  if (items.length < 2 || items.length > 10) {
    throw new CreatorCheckError("INVALID_INPUT", "compare takes between 2 and 10 creators.");
  }
  return rankOutcomes(await auditMany(items, options));
}

export interface PriceEstimate {
  handle: string;
  platform: CreatorPlatform;
  medianViews?: number;
  targetCpmUsd: number;
  fairPriceMaxUsd?: number;
  /** Prices at a low, target and high CPM, for a negotiation range. */
  bands?: { cpmUsd: number; priceUsd: number }[];
  quoteUsd?: number;
  impliedCpmUsd?: number;
  quoteAssessment?: "fair" | "high" | "overpriced";
  verdict: AuditReport["verdict"];
  note: string;
}

/** What one integration is worth at a target CPM, and how a quote compares. */
export function estimateSponsorshipPrice(
  report: AuditReport,
  options: { targetCpmUsd?: number; quoteUsd?: number } = {},
): PriceEstimate {
  const targetCpmUsd = options.targetCpmUsd ?? DEFAULT_TARGET_CPM_USD;
  const quoteUsd = options.quoteUsd ?? report.quoteUsd;
  const medianViews = report.metrics.medianViews;
  const base = {
    handle: report.profile.handle,
    platform: report.profile.platform,
    targetCpmUsd,
    verdict: report.verdict,
    ...(quoteUsd !== undefined ? { quoteUsd } : {}),
  };
  if (medianViews === undefined || medianViews <= 0) {
    return { ...base, note: "Not enough posts with view counts to price a sponsorship." };
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const cpms = [...new Set([Math.min(20, targetCpmUsd), targetCpmUsd, Math.max(60, targetCpmUsd)])];
  const fair = round2(fairPriceMaxUsd(medianViews, targetCpmUsd));
  const estimate: PriceEstimate = {
    ...base,
    medianViews,
    fairPriceMaxUsd: fair,
    bands: cpms.map((cpmUsd) => ({
      cpmUsd,
      priceUsd: round2(fairPriceMaxUsd(medianViews, cpmUsd)),
    })),
    note: `Priced on median views (${medianViews.toLocaleString("en-US")}), not the average, so one viral post doesn't set the price.`,
  };
  if (quoteUsd !== undefined) {
    const cpm = impliedCpmUsd(quoteUsd, medianViews);
    if (cpm !== undefined) {
      estimate.impliedCpmUsd = round2(cpm);
      estimate.quoteAssessment =
        cpm > CPM_FAIL_USD ? "overpriced" : cpm > CPM_WARN_USD ? "high" : "fair";
    }
  }
  if (report.verdict === "red") {
    estimate.note += " The audit verdict is red: check the flags before paying anything.";
  }
  return estimate;
}
