import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { hintFor, hintsEnabled } from "../core/hints.js";
import { formatOutcomes } from "../core/output.js";
import { CreatorCheckError } from "../core/provider.js";
import {
  type AuditOptions,
  auditCreator,
  compareCreators,
  estimateSponsorshipPrice,
} from "../core/run.js";
import { CREATORCHECK_VERSION } from "../providers/socialfetch/index.js";
import type { AuditReport } from "../schema/audit.js";
import { CreatorPlatformSchema } from "../schema/audit.js";

/**
 * Server options are set by whoever starts the server (the person configuring their agent), never
 * by the agent: tools have no provider parameter, so an agent can't decide to spend credits.
 */
export type McpServerOptions = Pick<
  AuditOptions,
  | "provider"
  | "fallback"
  | "apiKey"
  | "proxyUrl"
  | "fetchImpl"
  | "providers"
  | "env"
  | "now"
  | "governor"
>;

const creator = z
  .string()
  .min(1)
  .describe("Creator @handle, YouTube channel id, or YouTube/TikTok/Instagram profile URL");
const platform = CreatorPlatformSchema.optional().describe(
  "Platform for a bare @handle (default youtube). URLs carry their own platform.",
);
const quoteUsd = z
  .number()
  .positive()
  .optional()
  .describe("The creator's quoted price in USD for one integration");
const targetCpmUsd = z
  .number()
  .positive()
  .optional()
  .describe("CPM in USD you're willing to pay (default 35)");
const limit = z
  .number()
  .int()
  .min(1)
  .max(50)
  .optional()
  .describe("Recent posts to sample (default 12)");

function compact(report: AuditReport, includePosts: boolean): unknown {
  return includePosts ? report : { ...report, posts: undefined };
}

function errorResult(error: unknown, env: Record<string, string | undefined>) {
  const code = error instanceof CreatorCheckError ? error.code : "ERROR";
  const message = error instanceof Error ? error.message : String(error);
  const hint = hintsEnabled(undefined, env) ? hintFor(error) : undefined;
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `${code}: ${message}${hint ? `\n\n${hint.replace(/^ {6}/gm, "")}` : ""}`,
      },
    ],
  };
}

function textAndJson(text: string, value: unknown) {
  return {
    content: [
      { type: "text" as const, text },
      { type: "text" as const, text: JSON.stringify(value, null, 2) },
    ],
  };
}

export function createCreatorCheckServer(options: McpServerOptions = {}): McpServer {
  const env = options.env ?? process.env;
  const base: AuditOptions = { ...options, provider: options.provider ?? "local" };
  const server = new McpServer({ name: "creatorcheck", version: CREATORCHECK_VERSION });

  server.registerTool(
    "audit_creator",
    {
      title: "Audit a creator",
      description:
        "Audit a YouTube, TikTok or Instagram creator for view bots, fake engagement and outlier-inflated averages before a sponsorship. Returns a green/yellow/red verdict, a 0-100 score, median views, like and comment rates, red-flag codes and the fair maximum price at a target CPM.",
      inputSchema: {
        creator,
        platform,
        quote_usd: quoteUsd,
        target_cpm_usd: targetCpmUsd,
        limit,
        include_shorts: z.boolean().optional().describe("Score YouTube Shorts with long-form"),
        include_posts: z.boolean().optional().describe("Include the sampled posts in the result"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const report = await auditCreator(args.creator, {
          ...base,
          platform: args.platform,
          quoteUsd: args.quote_usd,
          targetCpmUsd: args.target_cpm_usd,
          limit: args.limit,
          includeShorts: args.include_shorts,
        });
        const summary = formatOutcomes(
          [{ input: args.creator, platform: report.profile.platform, report }],
          "table",
          { targetCpmUsd: args.target_cpm_usd },
        );
        return textAndJson(summary, compact(report, args.include_posts === true));
      } catch (error) {
        return errorResult(error, env);
      }
    },
  );

  server.registerTool(
    "compare_creators",
    {
      title: "Compare creators",
      description:
        "Audit 2-10 creators and rank them best first (green, yellow, red, then by score), with median views, like rate, red flags and fair price for each. Use it to shortlist creators for a sponsorship.",
      inputSchema: {
        creators: z.array(creator).min(2).max(10),
        platform,
        target_cpm_usd: targetCpmUsd,
        limit,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const outcomes = await compareCreators(args.creators, {
          ...base,
          platform: args.platform,
          targetCpmUsd: args.target_cpm_usd,
          limit: args.limit,
        });
        const summary = formatOutcomes(outcomes, "md", { targetCpmUsd: args.target_cpm_usd });
        const value = outcomes.map((o) =>
          o.report ? compact(o.report, false) : { input: o.input, error: o.error },
        );
        return textAndJson(summary, value);
      } catch (error) {
        return errorResult(error, env);
      }
    },
  );

  server.registerTool(
    "estimate_sponsorship_price",
    {
      title: "Estimate a fair sponsorship price",
      description:
        "Work out what one sponsored integration with a creator is worth at a target CPM, priced on median (not average) views, and judge a quoted price as fair, high (> $60 CPM) or overpriced (> $100 CPM).",
      inputSchema: {
        creator,
        platform,
        quote_usd: quoteUsd,
        target_cpm_usd: targetCpmUsd,
        limit,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const report = await auditCreator(args.creator, {
          ...base,
          platform: args.platform,
          quoteUsd: args.quote_usd,
          targetCpmUsd: args.target_cpm_usd,
          limit: args.limit,
        });
        const estimate = estimateSponsorshipPrice(report, {
          targetCpmUsd: args.target_cpm_usd,
          quoteUsd: args.quote_usd,
        });
        const lines = [
          `@${estimate.handle} (${estimate.platform}), verdict ${estimate.verdict}`,
          estimate.fairPriceMaxUsd !== undefined
            ? `Fair max price: $${Math.round(estimate.fairPriceMaxUsd).toLocaleString("en-US")} at $${estimate.targetCpmUsd} CPM`
            : "Fair price: not enough data",
        ];
        if (estimate.impliedCpmUsd !== undefined) {
          lines.push(
            `Quote $${estimate.quoteUsd} = $${estimate.impliedCpmUsd} CPM: ${estimate.quoteAssessment}`,
          );
        }
        lines.push(estimate.note);
        return textAndJson(lines.join("\n"), estimate);
      } catch (error) {
        return errorResult(error, env);
      }
    },
  );

  return server;
}

export async function runStdioServer(options: McpServerOptions = {}): Promise<void> {
  const server = createCreatorCheckServer(options);
  await server.connect(new StdioServerTransport());
}
