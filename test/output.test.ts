import { describe, expect, it } from "vitest";
import { parseCreatorList } from "../src/commands/batch.js";
import { formatOutcomes, resolveFormat } from "../src/core/output.js";
import { buildReport, rankOutcomes } from "../src/core/run.js";
import { NOW, botFarmPosts, healthyPosts, outlierPosts, snapshot } from "./helpers.js";

const good = buildReport(snapshot(healthyPosts(), { handle: "good" }), "local", {
  now: NOW,
  quoteUsd: 1_000,
});
const bot = buildReport(snapshot(botFarmPosts(), { handle: "=HYPERLINK(1)" }), "local", {
  now: NOW,
});
const mixed = buildReport(snapshot(outlierPosts(), { handle: "mixed" }), "local", { now: NOW });
const outcomes = rankOutcomes([
  { input: "@bot", report: bot },
  { input: "@missing", error: { code: "NOT_FOUND", message: "No creator" } },
  { input: "@mixed", report: mixed },
  { input: "@good", report: good },
]);

describe("output", () => {
  it("ranks green, yellow, red, then failures", () => {
    expect(outcomes.map((o) => o.input)).toEqual(["@good", "@mixed", "@bot", "@missing"]);
  });

  it("picks table on a terminal and jsonl when piped", () => {
    expect(resolveFormat(undefined, true)).toBe("table");
    expect(resolveFormat(undefined, false)).toBe("jsonl");
    expect(resolveFormat("CSV", false)).toBe("csv");
    expect(() => resolveFormat("xml", true)).toThrow(/Unknown format/);
  });

  it("prints a badge, fair max price and flags in the table", () => {
    const one = formatOutcomes([{ input: "@good", report: good }], "table", { color: false });
    expect(one).toContain("[GREEN] @good");
    expect(one).toContain("Fair max price $1,463 per integration at $35 CPM");
    expect(one).toContain("quote $1,000 = $23.92 CPM");
    const many = formatOutcomes(outcomes, "table", { color: false });
    expect(many).toContain("VIEW_BOT_SUSPECTED");
    expect(many).toContain("NOT_FOUND: No creator");
  });

  it("writes one JSON object per line for jsonl", () => {
    const lines = formatOutcomes(outcomes, "jsonl").split("\n");
    expect(lines).toHaveLength(4);
    expect(JSON.parse(lines[0] as string).verdict).toBe("green");
    expect(JSON.parse(lines[3] as string).error.code).toBe("NOT_FOUND");
  });

  it("writes CSV with formula injection neutralised", () => {
    const csv = formatOutcomes(outcomes, "csv").split("\n");
    expect(csv[0]?.startsWith("input,platform,handle,verdict,score")).toBe(true);
    expect(csv[3]).toContain("'=HYPERLINK(1)");
    expect(csv[3]).toContain("fail:VIEW_BOT_SUSPECTED");
  });

  it("writes a markdown sponsorship brief", () => {
    const md = formatOutcomes(outcomes, "md");
    expect(md).toContain("# Creator sponsorship brief");
    expect(md).toContain("## @good on YouTube: GREEN");
    expect(md).toContain("Don't book on these numbers");
  });
});

describe("parseCreatorList", () => {
  it("reads a TXT list with comments", () => {
    expect(parseCreatorList("# shortlist\n@a\n\nhttps://www.tiktok.com/@b\n")).toEqual([
      { input: "@a" },
      { input: "https://www.tiktok.com/@b" },
    ]);
  });

  it("reads a CSV with creator, platform and quote columns", () => {
    const csv = 'Creator,Platform,Quote\n@a,tiktok,"$1,200"\n"@b",,\n';
    expect(parseCreatorList(csv)).toEqual([
      { input: "@a", platform: "tiktok", quoteUsd: 1_200 },
      { input: "@b" },
    ]);
  });
});
