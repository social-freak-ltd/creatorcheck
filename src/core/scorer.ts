import type {
  AuditFlag,
  AuditMetrics,
  CreatorPlatform,
  PostSample,
  Verdict,
} from "../schema/audit.js";
import type { CreatorSnapshot } from "./provider.js";

/** Default target CPM in USD for B2B / developer sponsorships. */
export const DEFAULT_TARGET_CPM_USD = 35;
/** A post counts as settled (its views have mostly landed) once it is this old. */
export const SETTLE_DAYS = 7;
/** Fewer posts with view counts than this and we refuse to give a verdict. */
export const MIN_POSTS_WITH_VIEWS = 3;

/** Per-platform like-rate floor (likes / views, in percent) a healthy post should meet. */
export const LIKE_FLOOR_PCT: Record<CreatorPlatform, number> = {
  youtube: 2.0,
  tiktok: 2.0,
  instagram: 1.5,
};

/** Median like rate below this on real reach is the classic purchased-views signature. */
export const VIEW_BOT_LIKE_RATE_PCT = 0.8;
/** The view-bot check only applies once the median post has at least this many views. */
export const VIEW_BOT_MIN_MEDIAN_VIEWS = 5_000;
/** Mean / median above this means a few viral posts inflate the average. */
export const OUTLIER_RATIO_WARN = 2.5;
/** Share of Shorts in the sample at or above which long-form reach is diluted. */
export const SHORTS_DILUTION_SHARE = 0.5;
/** Implied CPM (USD) thresholds for a quoted price. */
export const CPM_WARN_USD = 60;
export const CPM_FAIL_USD = 100;
/** Share of posts meeting the like floor below which engagement is a hard fail. */
export const LIKE_FLOOR_FAIL_SHARE = 0.2;

export interface ScoreOptions {
  /** The creator's quoted price for one integration, in USD. */
  quoteUsd?: number;
  /** CPM (USD) you are willing to pay; drives `fairPriceMaxUsd`. Default $35. */
  targetCpmUsd?: number;
  /** Score YouTube Shorts together with long-form videos. */
  includeShorts?: boolean;
  /** Clock for settled-post detection (tests). */
  now?: Date;
}

export interface ScoreResult {
  verdict: Verdict;
  score: number;
  metrics: AuditMetrics;
  flags: AuditFlag[];
}

const DAY_MS = 86_400_000;

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] as number;
  if (sorted.length % 2 === 1) return hi;
  const lo = sorted[mid - 1] as number;
  return (lo + hi) / 2;
}

export function mean(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function round(value: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Piecewise-linear interpolation through ascending `[x, y]` points, clamped at the ends. */
function curve(x: number, points: ReadonlyArray<readonly [number, number]>): number {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return 0;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as readonly [number, number];
    const b = points[i] as readonly [number, number];
    if (x <= b[0]) return a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
  }
  return last[1];
}

function formatUsd(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function isShort(post: PostSample): boolean {
  return post.kind === "short";
}

/** True when the post is at least `SETTLE_DAYS` old, or its date is unknown (we can't tell). */
export function isSettled(post: PostSample, now: Date): boolean {
  if (!post.publishedAt) return true;
  const t = Date.parse(post.publishedAt);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t >= SETTLE_DAYS * DAY_MS;
}

function hasViews(post: PostSample): post is PostSample & { views: number } {
  return typeof post.views === "number";
}

function likeRatePct(post: PostSample): number | undefined {
  if (typeof post.likes !== "number" || typeof post.views !== "number" || post.views <= 0) {
    return undefined;
  }
  return (post.likes / post.views) * 100;
}

function commentRatePct(post: PostSample): number | undefined {
  if (typeof post.comments !== "number" || typeof post.views !== "number" || post.views <= 0) {
    return undefined;
  }
  return (post.comments / post.views) * 100;
}

/** Implied CPM in USD of a quote against median views. */
export function impliedCpmUsd(quoteUsd: number, medianViews: number): number | undefined {
  if (!(medianViews > 0) || !(quoteUsd > 0)) return undefined;
  return quoteUsd / (medianViews / 1000);
}

/** The most you should pay for one integration at `targetCpmUsd`. */
export function fairPriceMaxUsd(medianViews: number, targetCpmUsd: number): number {
  return (medianViews / 1000) * targetCpmUsd;
}

/**
 * Pure creator authenticity and sponsorship-pricing scorer.
 *
 * Works on settled posts (>= 7 days old) when there are enough of them; a post without a date
 * counts as settled. For YouTube, Shorts are scored separately from long-form unless
 * `includeShorts` is set, because a Shorts view is worth far less to a sponsor.
 */
export function scoreCreator(snapshot: CreatorSnapshot, options: ScoreOptions = {}): ScoreResult {
  const now = options.now ?? new Date();
  const targetCpm = options.targetCpmUsd ?? DEFAULT_TARGET_CPM_USD;
  const platform = snapshot.profile.platform;
  const floor = LIKE_FLOOR_PCT[platform];
  const flags: AuditFlag[] = [];
  const allPosts = snapshot.posts;

  // YouTube: long-form is what sponsors buy. Keep Shorts out unless asked, when we can.
  const longForm = allPosts.filter((p) => !isShort(p));
  const shorts = allPosts.filter(isShort);
  const useLongFormOnly =
    platform === "youtube" &&
    !options.includeShorts &&
    shorts.length > 0 &&
    longForm.filter(hasViews).length >= MIN_POSTS_WITH_VIEWS;
  const candidates = useLongFormOnly ? longForm : allPosts;

  const settled = candidates.filter((p) => isSettled(p, now));
  const settledWithViews = settled.filter(hasViews);
  let analysis = settledWithViews;
  if (settledWithViews.length < MIN_POSTS_WITH_VIEWS) {
    const anyWithViews = candidates.filter(hasViews);
    if (anyWithViews.length >= MIN_POSTS_WITH_VIEWS && anyWithViews.length > analysis.length) {
      analysis = anyWithViews;
      flags.push({
        code: "UNSETTLED_SAMPLE",
        severity: "info",
        message: `Fewer than ${MIN_POSTS_WITH_VIEWS} posts are ${SETTLE_DAYS}+ days old; recent posts are still gaining views, so view numbers may read low.`,
      });
    }
  }

  const metrics: AuditMetrics = {
    sampleCount: allPosts.length,
    settledCount: allPosts.filter((p) => isSettled(p, now)).length,
  };

  if (platform === "youtube" && allPosts.length > 0) {
    const share = shorts.length / allPosts.length;
    if (share >= SHORTS_DILUTION_SHARE) {
      flags.push({
        code: "SHORTS_DILUTION",
        severity: "warn",
        message: `${Math.round(share * 100)}% of sampled videos are Shorts; Shorts views are worth far less to a sponsor than long-form views.`,
      });
    }
  }

  if (analysis.length < MIN_POSTS_WITH_VIEWS) {
    flags.push({
      code: "INSUFFICIENT_DATA",
      severity: "info",
      message: `Only ${analysis.length} post(s) with view counts; at least ${MIN_POSTS_WITH_VIEWS} are needed for a verdict.`,
    });
    return { verdict: "insufficient_data", score: 0, metrics, flags };
  }

  const views = analysis.map((p) => p.views);
  const medianViews = median(views) as number;
  const meanViews = mean(views) as number;
  metrics.medianViews = Math.round(medianViews);
  metrics.meanViews = Math.round(meanViews);

  let outlierRatio: number | undefined;
  if (medianViews > 0) {
    outlierRatio = meanViews / medianViews;
    metrics.outlierRatio = round(outlierRatio);
  }

  const likeRates = analysis.map(likeRatePct).filter((v): v is number => v !== undefined);
  const commentRates = analysis.map(commentRatePct).filter((v): v is number => v !== undefined);
  const medianLikeRate = median(likeRates);
  const medianCommentRate = median(commentRates);
  if (medianLikeRate !== undefined) metrics.medianLikeRatePct = round(medianLikeRate, 3);
  if (medianCommentRate !== undefined) metrics.medianCommentRatePct = round(medianCommentRate, 3);

  const passing = likeRates.filter((r) => r >= floor).length;
  if (likeRates.length > 0) metrics.postsPassingLikeFloor = passing;

  const followers = snapshot.profile.followers;
  let viewsToFollowers: number | undefined;
  if (typeof followers === "number" && followers > 0) {
    viewsToFollowers = (medianViews / followers) * 100;
    metrics.viewsToFollowersPct = round(viewsToFollowers);
  }

  metrics.fairPriceMaxUsd = round(fairPriceMaxUsd(medianViews, targetCpm));
  let cpm: number | undefined;
  if (options.quoteUsd !== undefined) {
    cpm = impliedCpmUsd(options.quoteUsd, medianViews);
    if (cpm !== undefined) metrics.impliedCpmUsd = round(cpm);
  }

  // ---- Flags --------------------------------------------------------------------------------
  const viewBot =
    medianLikeRate !== undefined &&
    medianLikeRate < VIEW_BOT_LIKE_RATE_PCT &&
    medianViews >= VIEW_BOT_MIN_MEDIAN_VIEWS;
  if (viewBot) {
    flags.push({
      code: "VIEW_BOT_SUSPECTED",
      severity: "fail",
      message: `Median like rate is ${round(medianLikeRate as number, 2)}% on ${formatInt(medianViews)} median views. Real audiences like ${floor}%+; under ${VIEW_BOT_LIKE_RATE_PCT}% on this reach is the signature of purchased views.`,
    });
  } else if (medianLikeRate !== undefined) {
    const passShare = likeRates.length > 0 ? passing / likeRates.length : 1;
    if (passShare < LIKE_FLOOR_FAIL_SHARE) {
      flags.push({
        code: "LOW_ENGAGEMENT_FLOOR",
        severity: "fail",
        message: `Only ${passing}/${likeRates.length} posts reach a ${floor}% like rate (median ${round(medianLikeRate, 2)}%). Engagement is far below a healthy audience.`,
      });
    } else if (medianLikeRate < floor) {
      flags.push({
        code: "LOW_ENGAGEMENT_FLOOR",
        severity: "warn",
        message: `Median like rate is ${round(medianLikeRate, 2)}%, under the ${floor}% floor for ${platform}; ${passing}/${likeRates.length} posts meet it.`,
      });
    }
  } else {
    flags.push({
      code: "NO_LIKE_DATA",
      severity: "info",
      message: "Like counts are hidden or unavailable, so engagement could not be checked.",
    });
  }

  if (outlierRatio !== undefined && outlierRatio > OUTLIER_RATIO_WARN) {
    flags.push({
      code: "OUTLIER_INFLATED_MEAN",
      severity: "warn",
      message: `Average views (${formatInt(meanViews)}) are ${round(outlierRatio, 1)}x the median (${formatInt(medianViews)}): a few hits inflate the average. Price on the median.`,
    });
  }

  if (viewsToFollowers !== undefined && viewsToFollowers < 1) {
    flags.push({
      code: "LOW_REACH",
      severity: "info",
      message: `A typical post reaches ${round(viewsToFollowers, 2)}% of followers; the follower count overstates real reach.`,
    });
  }

  if (cpm !== undefined && options.quoteUsd !== undefined) {
    const fair = formatUsd(metrics.fairPriceMaxUsd);
    if (cpm > CPM_FAIL_USD) {
      flags.push({
        code: "OVERPRICED_CPM",
        severity: "fail",
        message: `Quote ${formatUsd(options.quoteUsd)} is a $${round(cpm, 2)} CPM on median views, over $${CPM_FAIL_USD}. Fair max at $${targetCpm} CPM is ${fair}.`,
      });
    } else if (cpm > CPM_WARN_USD) {
      flags.push({
        code: "OVERPRICED_CPM",
        severity: "warn",
        message: `Quote ${formatUsd(options.quoteUsd)} is a $${round(cpm, 2)} CPM on median views, over $${CPM_WARN_USD}. Fair max at $${targetCpm} CPM is ${fair}.`,
      });
    }
  }

  // ---- Score (0..100) -----------------------------------------------------------------------
  const likePts =
    medianLikeRate === undefined
      ? 20
      : curve(medianLikeRate / floor, [
          [0, 0],
          [0.4, 5],
          [1, 28],
          [1.5, 36],
          [2, 40],
        ]);
  const consistencyPts = likeRates.length > 0 ? (passing / likeRates.length) * 15 : 7.5;
  const commentPts =
    medianCommentRate === undefined
      ? 5
      : curve(medianCommentRate, [
          [0, 0],
          [0.02, 3],
          [0.05, 6],
          [0.1, 9],
          [0.2, 10],
        ]);
  const outlierPts =
    outlierRatio === undefined
      ? 10
      : curve(outlierRatio, [
          [1.5, 20],
          [2.5, 12],
          [4, 4],
          [6, 0],
        ]);
  const reachPts =
    viewsToFollowers === undefined
      ? 8
      : curve(viewsToFollowers, [
          [0, 0],
          [1, 3],
          [5, 9],
          [10, 12],
          [20, 15],
        ]);

  let score = likePts + consistencyPts + commentPts + outlierPts + reachPts;
  for (const flag of flags) {
    if (flag.code === "VIEW_BOT_SUSPECTED") score = Math.min(score, 30);
    else if (flag.code === "LOW_ENGAGEMENT_FLOOR" && flag.severity === "fail")
      score = Math.min(score, 40);
    else if (flag.code === "OVERPRICED_CPM") score -= flag.severity === "fail" ? 10 : 5;
    else if (flag.code === "SHORTS_DILUTION") score -= 5;
  }
  score = Math.round(clamp(score, 0, 100));

  return { verdict: verdictFor(score, flags), score, metrics, flags };
}

/**
 * green: score >= 70 with no warn or fail flag. red: any fail flag, or score < 45.
 * yellow: everything in between, including a strong score that carries a warning.
 */
export function verdictFor(score: number, flags: readonly AuditFlag[]): Verdict {
  if (flags.some((f) => f.severity === "fail") || score < 45) return "red";
  if (score >= 70 && !flags.some((f) => f.severity === "warn")) return "green";
  return "yellow";
}

/** Sort key: green, yellow, red, insufficient. */
export const VERDICT_RANK: Record<Verdict, number> = {
  green: 0,
  yellow: 1,
  red: 2,
  insufficient_data: 3,
};
