import { HintEmitter, hintsEnabled } from "../core/hints.js";
import { type OutputFormat, colorEnabled, formatOutcomes, resolveFormat } from "../core/output.js";
import { CreatorCheckError } from "../core/provider.js";
import type { AuditOptions, AuditOutcome, FallbackChoice, ProviderChoice } from "../core/run.js";
import { type CreatorPlatform, CreatorPlatformSchema } from "../schema/audit.js";

/** Options shared by audit, batch and compare. */
export const auditArgs = {
  platform: {
    type: "string",
    alias: "p",
    description: "youtube | tiktok | instagram, for bare @handles (default youtube)",
  },
  quote: {
    type: "string",
    description: "Creator's quoted price in USD for one integration, e.g. 750",
  },
  "target-cpm": {
    type: "string",
    description: "CPM in USD you're willing to pay (default 35)",
  },
  limit: {
    type: "string",
    alias: "n",
    description: "Recent posts to sample per creator (default 12, max 50)",
  },
  "include-shorts": {
    type: "boolean",
    description: "Score YouTube Shorts together with long-form videos",
  },
  format: {
    type: "string",
    alias: "f",
    description: "table | json | jsonl | csv | md (default table on a terminal, jsonl when piped)",
  },
  provider: {
    type: "string",
    description: "local (free, default) | socialfetch (hosted API, spends credits)",
  },
  fallback: {
    type: "string",
    description: "none (default) | socialfetch: use Social Fetch when local is blocked",
  },
  proxy: {
    type: "string",
    description: "HTTP(S) proxy URL for local fetching",
  },
  hints: {
    type: "boolean",
    default: true,
    description: "Hide the one-time hint shown when a site blocks local fetching",
  },
  verbose: {
    type: "boolean",
    alias: "v",
    description: "Log progress to stderr",
  },
} as const;

export type RawArgs = Record<string, string | boolean | string[] | undefined>;

function str(args: RawArgs, key: string): string | undefined {
  const v = args[key];
  if (typeof v === "string" && v.trim() !== "") return v.trim();
  return undefined;
}

export function invalid(message: string): CreatorCheckError {
  return new CreatorCheckError("INVALID_INPUT", message);
}

export function parsePlatform(value: string | undefined): CreatorPlatform | undefined {
  if (value === undefined) return undefined;
  const parsed = CreatorPlatformSchema.safeParse(value.toLowerCase());
  if (!parsed.success)
    throw invalid(`--platform must be youtube, tiktok or instagram, not "${value}".`);
  return parsed.data;
}

export function parsePositive(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value.replace(/^\$/, "").replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0)
    throw invalid(`${name} must be a positive number, not "${value}".`);
  return n;
}

export interface ParsedRunArgs {
  options: AuditOptions;
  format: OutputFormat;
  color: boolean;
  hints: HintEmitter;
  credits: { total: number };
}

export function parseRunArgs(
  args: RawArgs,
  stdout: { isTTY?: boolean } = process.stdout,
): ParsedRunArgs {
  const provider = (str(args, "provider") ?? "local").toLowerCase();
  if (provider !== "local" && provider !== "socialfetch") {
    throw invalid(`--provider must be local or socialfetch, not "${provider}".`);
  }
  const fallback = (str(args, "fallback") ?? "none").toLowerCase();
  if (fallback !== "none" && fallback !== "socialfetch") {
    throw invalid(`--fallback must be none or socialfetch, not "${fallback}".`);
  }
  const limit = parsePositive(str(args, "limit"), "--limit");
  const credits = { total: 0 };
  const verbose = args.verbose === true;
  const hints = new HintEmitter({
    enabled: hintsEnabled(args.hints === false ? false : undefined),
  });
  const options: AuditOptions = {
    platform: parsePlatform(str(args, "platform")),
    quoteUsd: parsePositive(str(args, "quote"), "--quote"),
    targetCpmUsd: parsePositive(str(args, "target-cpm"), "--target-cpm"),
    limit: limit === undefined ? undefined : Math.floor(limit),
    includeShorts: args["include-shorts"] === true,
    provider: provider as ProviderChoice,
    fallback: fallback as FallbackChoice,
    proxyUrl: str(args, "proxy"),
    verbose,
    hints,
    onCredits: (n) => {
      credits.total += n;
    },
    onFallback: ({ platform, reason }) => {
      process.stderr.write(
        `creatorcheck: local ${platform} fetch failed (${reason}); using Social Fetch.\n`,
      );
    },
  };
  return {
    options,
    format: resolveFormat(str(args, "format"), stdout.isTTY === true),
    color: colorEnabled(stdout),
    hints,
    credits,
  };
}

export function printOutcomes(outcomes: readonly AuditOutcome[], parsed: ParsedRunArgs): void {
  const text = formatOutcomes(outcomes, parsed.format, {
    color: parsed.color,
    targetCpmUsd: parsed.options.targetCpmUsd,
  });
  process.stdout.write(`${text}\n`);
  if (parsed.credits.total > 0) {
    process.stderr.write(`creatorcheck: spent ${parsed.credits.total} Social Fetch credit(s).\n`);
  }
}

/** Print an error and set a failing exit code. */
export function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof CreatorCheckError ? `${error.code}: ` : "";
  process.stderr.write(`creatorcheck: ${code}${message}\n`);
  process.exitCode = 1;
}

/** Exit code for a set of outcomes: 0 all fine, 1 any failed to fetch. */
export function exitCodeFor(outcomes: readonly AuditOutcome[]): number {
  return outcomes.some((o) => o.error) ? 1 : 0;
}
