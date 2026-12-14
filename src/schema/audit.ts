import { z } from "zod";

export const CreatorPlatformSchema = z.enum(["youtube", "tiktok", "instagram"]);
export type CreatorPlatform = z.infer<typeof CreatorPlatformSchema>;

export const ProviderIdSchema = z.enum(["local", "socialfetch"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const VerdictSchema = z.enum(["green", "yellow", "red", "insufficient_data"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const ContentKindSchema = z.enum(["long_form", "short", "reel", "post", "unknown"]);
export type ContentKind = z.infer<typeof ContentKindSchema>;

export const CreatorProfileSchema = z.object({
  platform: CreatorPlatformSchema,
  handle: z.string().min(1),
  id: z.string().optional(),
  displayName: z.string().optional(),
  url: z.string().url(),
  followers: z.number().int().nonnegative().optional(),
  totalPosts: z.number().int().nonnegative().optional(),
  verified: z.boolean().optional(),
  bio: z.string().optional(),
});
export type CreatorProfile = z.infer<typeof CreatorProfileSchema>;

export const PostSampleSchema = z.object({
  id: z.string().min(1),
  url: z.string().url(),
  title: z.string().optional(),
  kind: ContentKindSchema.default("unknown"),
  publishedAt: z.string().optional(),
  durationSec: z.number().nonnegative().optional(),
  views: z.number().int().nonnegative().optional(),
  likes: z.number().int().nonnegative().optional(),
  comments: z.number().int().nonnegative().optional(),
  shares: z.number().int().nonnegative().optional(),
});
export type PostSample = z.infer<typeof PostSampleSchema>;

export const AuditFlagSchema = z.object({
  code: z.string().min(1),
  severity: z.enum(["info", "warn", "fail"]),
  message: z.string().min(1),
});
export type AuditFlag = z.infer<typeof AuditFlagSchema>;

export const AuditMetricsSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  settledCount: z.number().int().nonnegative(),
  medianViews: z.number().nonnegative().optional(),
  meanViews: z.number().nonnegative().optional(),
  outlierRatio: z.number().nonnegative().optional(),
  medianLikeRatePct: z.number().nonnegative().optional(),
  medianCommentRatePct: z.number().nonnegative().optional(),
  viewsToFollowersPct: z.number().nonnegative().optional(),
  postsPassingLikeFloor: z.number().int().nonnegative().optional(),
  impliedCpmUsd: z.number().nonnegative().optional(),
  fairPriceMaxUsd: z.number().nonnegative().optional(),
});
export type AuditMetrics = z.infer<typeof AuditMetricsSchema>;

export const AuditReportSchema = z.object({
  profile: CreatorProfileSchema,
  verdict: VerdictSchema,
  score: z.number().min(0).max(100),
  metrics: AuditMetricsSchema,
  flags: z.array(AuditFlagSchema),
  posts: z.array(PostSampleSchema),
  quoteUsd: z.number().positive().optional(),
  source: z.object({
    provider: ProviderIdSchema,
    fetchedAt: z.string().datetime(),
    schemaVersion: z.literal(1),
  }),
});
export type AuditReport = z.infer<typeof AuditReportSchema>;
