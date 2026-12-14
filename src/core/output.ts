import type { AuditFlag, AuditReport, CreatorPlatform, Verdict } from "../schema/audit.js";
import type { AuditOutcome } from "./run.js";
import { DEFAULT_TARGET_CPM_USD } from "./scorer.js";

export const OUTPUT_FORMATS = ["table", "json", "jsonl", "csv", "md"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface FormatOptions {
  color?: boolean;
  targetCpmUsd?: number;
}

/** `table` on a terminal, `jsonl` when piped, unless a format was asked for. */
export function resolveFormat(requested: string | undefined, isTTY: boolean): OutputFormat {
  if (requested) {
    const f = requested.toLowerCase();
    if ((OUTPUT_FORMATS as readonly string[]).includes(f)) return f as OutputFormat;
    throw new Error(`Unknown format "${requested}". Use one of: ${OUTPUT_FORMATS.join(", ")}.`);
  }
  return isTTY ? "table" : "jsonl";
}

export function colorEnabled(
  stream: { isTTY?: boolean },
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0") return true;
  return stream.isTTY === true;
}

const PLATFORM_LABEL: Record<CreatorPlatform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
};

const VERDICT_LABEL: Record<Verdict, string> = {
  green: "GREEN",
  yellow: "YELLOW",
  red: "RED",
  insufficient_data: "NO DATA",
};

const ANSI = {
  reset: "\u001b[0m",
  bold: "\u001b[1m",
  dim: "\u001b[2m",
  red: "\u001b[31m",
  green: "\u001b[32m",
  yellow: "\u001b[33m",
  black: "\u001b[30m",
  bgRed: "\u001b[41m",
  bgGreen: "\u001b[42m",
  bgYellow: "\u001b[43m",
  bgGray: "\u001b[100m",
};

function paint(on: boolean, codes: string, text: string): string {
  return on ? `${codes}${text}${ANSI.reset}` : text;
}

export function badge(verdict: Verdict, color = false): string {
  const label = ` ${VERDICT_LABEL[verdict]} `;
  if (!color) return `[${VERDICT_LABEL[verdict]}]`;
  const bg =
    verdict === "green"
      ? ANSI.bgGreen
      : verdict === "yellow"
        ? ANSI.bgYellow
        : verdict === "red"
          ? ANSI.bgRed
          : ANSI.bgGray;
  return `${ANSI.bold}${ANSI.black}${bg}${label}${ANSI.reset}`;
}

function int(n: number | undefined): string {
  return n === undefined ? "–" : Math.round(n).toLocaleString("en-US");
}

function pct(n: number | undefined, digits = 2): string {
  return n === undefined ? "–" : `${n.toFixed(digits)}%`;
}

function usd(n: number | undefined): string {
  return n === undefined ? "–" : `$${Math.round(n).toLocaleString("en-US")}`;
}

function usdCents(n: number | undefined): string {
  return n === undefined ? "–" : `$${n.toFixed(2)}`;
}

function ratio(n: number | undefined): string {
  return n === undefined ? "–" : `${n.toFixed(2)}x`;
}

function flagMark(flag: AuditFlag, color: boolean): string {
  if (flag.severity === "fail") return paint(color, ANSI.red, "✗");
  if (flag.severity === "warn") return paint(color, ANSI.yellow, "!");
  return paint(color, ANSI.dim, "i");
}

function displayName(report: AuditReport): string {
  return `@${report.profile.handle}`;
}

// ---- table --------------------------------------------------------------------------------------

function reportBlock(report: AuditReport, opts: FormatOptions): string {
  const color = opts.color === true;
  const m = report.metrics;
  const cpm = opts.targetCpmUsd ?? DEFAULT_TARGET_CPM_USD;
  const lines: string[] = [];
  const name = report.profile.displayName ? ` (${report.profile.displayName})` : "";
  lines.push(
    `${badge(report.verdict, color)} ${paint(color, ANSI.bold, displayName(report))}${name} · ${PLATFORM_LABEL[report.profile.platform]} · score ${report.score}/100`,
  );
  lines.push(
    `  Followers ${int(report.profile.followers)} · sampled ${m.sampleCount} posts (${m.settledCount} settled) · via ${report.source.provider}`,
  );
  if (m.medianViews !== undefined) {
    lines.push(
      `  Median views ${int(m.medianViews)} · mean ${int(m.meanViews)} (${ratio(m.outlierRatio)}) · views/followers ${pct(m.viewsToFollowersPct, 1)}`,
    );
    lines.push(
      `  Like rate ${pct(m.medianLikeRatePct)} · comment rate ${pct(m.medianCommentRatePct, 3)} · posts over like floor ${m.postsPassingLikeFloor ?? "–"}`,
    );
    let price = `  Fair max price ${paint(color, ANSI.bold, usd(m.fairPriceMaxUsd))} per integration at $${cpm} CPM`;
    if (report.quoteUsd !== undefined) {
      price += ` · quote ${usd(report.quoteUsd)} = ${usdCents(m.impliedCpmUsd)} CPM`;
    }
    lines.push(price);
  }
  if (report.flags.length === 0) {
    lines.push(`  ${paint(color, ANSI.green, "✓")} No red flags.`);
  } else {
    for (const flag of report.flags) {
      lines.push(`  ${flagMark(flag, color)} ${flag.code}: ${flag.message}`);
    }
  }
  return lines.join("\n");
}

function pad(text: string, width: number, right = false): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI codes to measure width
  const visible = text.replace(/\u001b\[[0-9;]*m/g, "").length;
  const fill = " ".repeat(Math.max(0, width - visible));
  return right ? fill + text : text + fill;
}

function rankingTable(outcomes: readonly AuditOutcome[], opts: FormatOptions): string {
  const color = opts.color === true;
  const header = [
    "#",
    "Creator",
    "Platform",
    "Verdict",
    "Score",
    "Median views",
    "Like %",
    "Mean/median",
    "Fair max",
    "Flags",
  ];
  const rows: string[][] = outcomes.map((o, i) => {
    const r = o.report;
    if (!r) {
      return [
        String(i + 1),
        o.input,
        o.platform ? PLATFORM_LABEL[o.platform] : "–",
        paint(color, ANSI.red, "ERROR"),
        "–",
        "–",
        "–",
        "–",
        "–",
        `${o.error?.code ?? "ERROR"}: ${o.error?.message ?? ""}`,
      ];
    }
    const flags = r.flags.filter((f) => f.severity !== "info").map((f) => f.code);
    return [
      String(i + 1),
      displayName(r),
      PLATFORM_LABEL[r.profile.platform],
      badge(r.verdict, color),
      String(r.score),
      int(r.metrics.medianViews),
      pct(r.metrics.medianLikeRatePct),
      ratio(r.metrics.outlierRatio),
      usd(r.metrics.fairPriceMaxUsd),
      flags.join(", ") || "–",
    ];
  });
  const numeric = new Set([0, 4, 5, 6, 7, 8]);
  const widths = header.map((h, c) =>
    Math.max(
      h.length,
      // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI codes to measure width
      ...rows.map((row) => (row[c] ?? "").replace(/\u001b\[[0-9;]*m/g, "").length),
    ),
  );
  const fmt = (row: string[]) =>
    row
      .map((cell, c) => (c === row.length - 1 ? cell : pad(cell, widths[c] ?? 0, numeric.has(c))))
      .join("  ");
  return [paint(color, ANSI.bold, fmt(header)), ...rows.map(fmt)].join("\n");
}

export function formatTable(outcomes: readonly AuditOutcome[], opts: FormatOptions = {}): string {
  if (outcomes.length === 1) {
    const only = outcomes[0] as AuditOutcome;
    if (only.report) return reportBlock(only.report, opts);
    return `${paint(opts.color === true, ANSI.red, "✗")} ${only.input}: ${only.error?.message ?? "failed"}`;
  }
  const blocks = outcomes
    .filter((o) => o.report)
    .map((o) => reportBlock(o.report as AuditReport, opts));
  return [rankingTable(outcomes, opts), "", ...blocks.flatMap((b) => [b, ""])].join("\n").trimEnd();
}

// ---- csv ----------------------------------------------------------------------------------------

export const CSV_COLUMNS = [
  "input",
  "platform",
  "handle",
  "verdict",
  "score",
  "followers",
  "sample_count",
  "settled_count",
  "median_views",
  "mean_views",
  "outlier_ratio",
  "median_like_rate_pct",
  "median_comment_rate_pct",
  "views_to_followers_pct",
  "posts_passing_like_floor",
  "quote_usd",
  "implied_cpm_usd",
  "fair_price_max_usd",
  "flags",
  "error",
] as const;

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return "";
  let s = String(value);
  // Neutralise spreadsheet formula injection from creator-controlled text.
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function formatCsv(outcomes: readonly AuditOutcome[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const o of outcomes) {
    const r = o.report;
    const m = r?.metrics;
    const row: Record<(typeof CSV_COLUMNS)[number], unknown> = {
      input: o.input,
      platform: r?.profile.platform ?? o.platform,
      handle: r?.profile.handle,
      verdict: r?.verdict,
      score: r?.score,
      followers: r?.profile.followers,
      sample_count: m?.sampleCount,
      settled_count: m?.settledCount,
      median_views: m?.medianViews,
      mean_views: m?.meanViews,
      outlier_ratio: m?.outlierRatio,
      median_like_rate_pct: m?.medianLikeRatePct,
      median_comment_rate_pct: m?.medianCommentRatePct,
      views_to_followers_pct: m?.viewsToFollowersPct,
      posts_passing_like_floor: m?.postsPassingLikeFloor,
      quote_usd: r?.quoteUsd,
      implied_cpm_usd: m?.impliedCpmUsd,
      fair_price_max_usd: m?.fairPriceMaxUsd,
      flags: r?.flags.map((f) => `${f.severity}:${f.code}`).join(" "),
      error: o.error ? `${o.error.code}: ${o.error.message}` : undefined,
    };
    lines.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(","));
  }
  return lines.join("\n");
}

// ---- markdown sponsorship brief -----------------------------------------------------------------

function mdEscape(text: string): string {
  return text.replace(/([\\`*_[\]|<>])/g, "\\$1");
}

function mdReport(report: AuditReport, opts: FormatOptions): string {
  const m = report.metrics;
  const cpm = opts.targetCpmUsd ?? DEFAULT_TARGET_CPM_USD;
  const platform = PLATFORM_LABEL[report.profile.platform];
  const out: string[] = [];
  out.push(
    `## ${mdEscape(displayName(report))} on ${platform}: ${VERDICT_LABEL[report.verdict]} (${report.score}/100)`,
  );
  out.push("");
  out.push(`Profile: <${report.profile.url}>`);
  out.push("");
  out.push("| Metric | Value |");
  out.push("| --- | --- |");
  out.push(`| Followers | ${int(report.profile.followers)} |`);
  out.push(`| Posts sampled (settled) | ${m.sampleCount} (${m.settledCount}) |`);
  out.push(`| Median views | ${int(m.medianViews)} |`);
  out.push(`| Mean views (mean/median) | ${int(m.meanViews)} (${ratio(m.outlierRatio)}) |`);
  out.push(`| Median like rate | ${pct(m.medianLikeRatePct)} |`);
  out.push(`| Median comment rate | ${pct(m.medianCommentRatePct, 3)} |`);
  out.push(`| Views / followers | ${pct(m.viewsToFollowersPct, 1)} |`);
  out.push(`| Posts over like floor | ${m.postsPassingLikeFloor ?? "–"} |`);
  out.push(`| Fair max price at $${cpm} CPM | ${usd(m.fairPriceMaxUsd)} |`);
  if (report.quoteUsd !== undefined) {
    out.push(`| Quote | ${usd(report.quoteUsd)} (${usdCents(m.impliedCpmUsd)} CPM) |`);
  }
  out.push("");
  out.push("### Flags");
  out.push("");
  if (report.flags.length === 0) out.push("- None.");
  for (const f of report.flags) {
    out.push(`- **${f.severity.toUpperCase()} ${f.code}**: ${mdEscape(f.message)}`);
  }
  out.push("");
  out.push("### Recommendation");
  out.push("");
  out.push(recommendation(report, cpm));
  return out.join("\n");
}

function recommendation(report: AuditReport, cpm: number): string {
  const fair = usd(report.metrics.fairPriceMaxUsd);
  switch (report.verdict) {
    case "green":
      return `Engagement looks authentic. Pay up to ${fair} per integration at a $${cpm} CPM.`;
    case "yellow":
      return `Worth a conversation, with care: address the warnings above and keep the price at or below ${fair}.`;
    case "red":
      return "Don't book on these numbers. Ask the creator for first-party analytics (retention, traffic sources, geography) before going further.";
    case "insufficient_data":
      return "Not enough public data to judge. Ask the creator for analytics screenshots.";
  }
}

export function formatMarkdown(
  outcomes: readonly AuditOutcome[],
  opts: FormatOptions = {},
): string {
  const out: string[] = ["# Creator sponsorship brief", ""];
  if (outcomes.length > 1) {
    out.push("| # | Creator | Platform | Verdict | Score | Median views | Like rate | Fair max |");
    out.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    outcomes.forEach((o, i) => {
      const r = o.report;
      if (!r) {
        out.push(`| ${i + 1} | ${mdEscape(o.input)} | – | ERROR | – | – | – | – |`);
        return;
      }
      out.push(
        `| ${i + 1} | ${mdEscape(displayName(r))} | ${PLATFORM_LABEL[r.profile.platform]} | ${VERDICT_LABEL[r.verdict]} | ${r.score} | ${int(r.metrics.medianViews)} | ${pct(r.metrics.medianLikeRatePct)} | ${usd(r.metrics.fairPriceMaxUsd)} |`,
      );
    });
    out.push("");
  }
  for (const o of outcomes) {
    if (o.report) out.push(mdReport(o.report, opts), "");
    else
      out.push(
        `## ${mdEscape(o.input)}`,
        "",
        `Audit failed: ${mdEscape(o.error?.message ?? "unknown error")}`,
        "",
      );
  }
  out.push(
    "_Generated by [creatorcheck](https://github.com/social-freak-ltd/creatorcheck) from public data._",
  );
  return out.join("\n");
}

// ---- dispatch -----------------------------------------------------------------------------------

function jsonValue(o: AuditOutcome): unknown {
  return o.report ?? { input: o.input, platform: o.platform, error: o.error };
}

export function formatOutcomes(
  outcomes: readonly AuditOutcome[],
  format: OutputFormat,
  opts: FormatOptions = {},
): string {
  switch (format) {
    case "table":
      return formatTable(outcomes, opts);
    case "json":
      return JSON.stringify(
        outcomes.length === 1 ? jsonValue(outcomes[0] as AuditOutcome) : outcomes.map(jsonValue),
        null,
        2,
      );
    case "jsonl":
      return outcomes.map((o) => JSON.stringify(jsonValue(o))).join("\n");
    case "csv":
      return formatCsv(outcomes);
    case "md":
      return formatMarkdown(outcomes, opts);
  }
}
