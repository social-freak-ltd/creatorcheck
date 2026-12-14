export {
  AuthError,
  BlockedError,
  CreatorCheckError,
  NeedsCloudError,
  NotFoundError,
  SchemaDriftError,
} from "./core/provider.js";
export type {
  CreatorSnapshot,
  DoctorResult,
  Provider,
  RunCtx,
  SupportInfo,
  SupportLevel,
} from "./core/provider.js";
export {
  AuditFlagSchema,
  AuditMetricsSchema,
  AuditReportSchema,
  ContentKindSchema,
  CreatorPlatformSchema,
  CreatorProfileSchema,
  PostSampleSchema,
  ProviderIdSchema,
  VerdictSchema,
} from "./schema/audit.js";
export type {
  AuditFlag,
  AuditMetrics,
  AuditReport,
  ContentKind,
  CreatorPlatform,
  CreatorProfile,
  PostSample,
  ProviderId,
  Verdict,
} from "./schema/audit.js";
export {
  CPM_FAIL_USD,
  CPM_WARN_USD,
  DEFAULT_TARGET_CPM_USD,
  LIKE_FLOOR_PCT,
  fairPriceMaxUsd,
  impliedCpmUsd,
  scoreCreator,
  verdictFor,
} from "./core/scorer.js";
export type { ScoreOptions, ScoreResult } from "./core/scorer.js";
export {
  auditCreator,
  auditMany,
  buildReport,
  compareCreators,
  estimateSponsorshipPrice,
  rankOutcomes,
} from "./core/run.js";
export type {
  AuditInput,
  AuditOptions,
  AuditOutcome,
  FallbackChoice,
  PriceEstimate,
  ProviderChoice,
} from "./core/run.js";
export { detectCreator } from "./core/detect.js";
export type { DetectedCreator } from "./core/detect.js";
export { Governor } from "./core/governor.js";
export { HintEmitter, hintFor, hintsEnabled } from "./core/hints.js";
export { formatOutcomes, resolveFormat } from "./core/output.js";
export type { OutputFormat } from "./core/output.js";
export {
  SocialFetchProvider,
  createSocialFetchProvider,
} from "./providers/socialfetch/index.js";
export { createCreatorCheckServer } from "./mcp/server.js";
