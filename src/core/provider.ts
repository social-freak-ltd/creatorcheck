import type { CreatorPlatform, CreatorProfile, PostSample, ProviderId } from "../schema/audit.js";

export type SupportLevel = "yes" | "limited" | "cloud-only";

export interface SupportInfo {
  level: SupportLevel;
  reason: string;
  localNote?: string;
}

export interface RunCtx {
  signal?: AbortSignal;
  proxyUrl?: string;
  apiKey?: string;
  verbose?: boolean;
  onCredits?: (credits: number) => void;
  fetchImpl?: typeof fetch;
}

export interface CreatorSnapshot {
  profile: CreatorProfile;
  posts: PostSample[];
}

export interface DoctorResult {
  platform: CreatorPlatform;
  reachable: boolean;
  status?: number;
  latencyMs: number;
  detail: string;
}

export interface Provider {
  readonly id: ProviderId;
  supports(platform: CreatorPlatform): SupportInfo;
  fetchCreator(
    input: {
      platform: CreatorPlatform;
      handleOrUrl: string;
      limit: number;
      includeShorts?: boolean;
    },
    ctx: RunCtx,
  ): Promise<CreatorSnapshot>;
  doctor?(platform: CreatorPlatform, ctx: RunCtx): Promise<DoctorResult>;
}

export class CreatorCheckError extends Error {
  readonly code: string;
  readonly platform?: CreatorPlatform;
  constructor(code: string, message: string, platform?: CreatorPlatform) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.platform = platform;
  }
}

export class BlockedError extends CreatorCheckError {
  readonly status?: number;
  readonly afterCount: number;
  constructor(input: {
    platform: CreatorPlatform;
    message: string;
    status?: number;
    afterCount?: number;
  }) {
    super("BLOCKED", input.message, input.platform);
    this.status = input.status;
    this.afterCount = input.afterCount ?? 0;
  }
}

export class NeedsCloudError extends CreatorCheckError {
  readonly reason: string;
  constructor(platform: CreatorPlatform, reason: string) {
    super("NEEDS_CLOUD", reason, platform);
    this.reason = reason;
  }
}

export class NotFoundError extends CreatorCheckError {
  constructor(platform: CreatorPlatform, message: string) {
    super("NOT_FOUND", message, platform);
  }
}

export class SchemaDriftError extends CreatorCheckError {
  constructor(platform: CreatorPlatform, message: string) {
    super("SCHEMA_DRIFT", message, platform);
  }
}

export class AuthError extends CreatorCheckError {
  constructor(message: string) {
    super("AUTH_REQUIRED", message);
  }
}
