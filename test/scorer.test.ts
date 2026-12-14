import { describe, expect, it } from "vitest";
import { buildReport } from "../src/core/run.js";
import { median, scoreCreator } from "../src/core/scorer.js";
import { AuditReportSchema } from "../src/schema/audit.js";
import { NOW, botFarmPosts, healthyPosts, outlierPosts, post, snapshot } from "./helpers.js";

const codes = (flags: { code: string }[]) => flags.map((f) => f.code);

describe("median", () => {
  it("handles odd, even and empty input", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
});

describe("scoreCreator", () => {
  it("rates a healthy authentic creator green with a fair price", () => {
    const result = scoreCreator(snapshot(healthyPosts(), { followers: 300_000 }), { now: NOW });
    expect(result.verdict).toBe("green");
    expect(result.score).toBeGreaterThanOrEqual(85);
    expect(result.flags.filter((f) => f.severity !== "info")).toEqual([]);
    expect(result.metrics.medianViews).toBe(41_800);
    expect(result.metrics.medianLikeRatePct).toBeGreaterThan(3.5);
    expect(result.metrics.postsPassingLikeFloor).toBe(10);
    expect(result.metrics.outlierRatio).toBeLessThan(1.1);
    // (41,800 / 1000) * $35
    expect(result.metrics.fairPriceMaxUsd).toBe(1463);
    expect(result.metrics.viewsToFollowersPct).toBeCloseTo(13.93, 1);
  });

  it("catches a 0.05% like-rate view-bot farm", () => {
    const result = scoreCreator(snapshot(botFarmPosts()), { now: NOW });
    expect(result.verdict).toBe("red");
    expect(result.score).toBeLessThanOrEqual(30);
    const bot = result.flags.find((f) => f.code === "VIEW_BOT_SUSPECTED");
    expect(bot?.severity).toBe("fail");
    expect(result.metrics.medianLikeRatePct).toBeCloseTo(0.05, 2);
    expect(codes(result.flags)).not.toContain("LOW_ENGAGEMENT_FLOOR");
  });

  it("catches a 0.5% like rate on real reach as view-botted", () => {
    const posts = [20_000, 22_000, 19_000, 21_000, 25_000].map((v) => post(v, 0.5));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(codes(result.flags)).toContain("VIEW_BOT_SUSPECTED");
    expect(result.verdict).toBe("red");
  });

  it("does not call view bots under 5,000 median views, but still fails weak engagement", () => {
    const posts = [2_000, 2_100, 1_900, 2_050, 1_950].map((v) => post(v, 0.5));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(codes(result.flags)).not.toContain("VIEW_BOT_SUSPECTED");
    const low = result.flags.find((f) => f.code === "LOW_ENGAGEMENT_FLOOR");
    expect(low?.severity).toBe("fail");
    expect(result.verdict).toBe("red");
  });

  it("warns on a like rate under the YouTube floor when most posts are close", () => {
    const posts = [10_000, 11_000, 12_000, 9_000, 10_500].map((v, i) => post(v, i < 2 ? 2.1 : 1.8));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    const low = result.flags.find((f) => f.code === "LOW_ENGAGEMENT_FLOOR");
    expect(low?.severity).toBe("warn");
    expect(result.verdict).toBe("yellow");
  });

  it("fails engagement when fewer than 2 in 10 posts meet the floor", () => {
    const posts = Array.from({ length: 10 }, (_, i) => post(3_000 + i * 100, i === 0 ? 2.5 : 1.0));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.metrics.postsPassingLikeFloor).toBe(1);
    expect(result.flags.find((f) => f.code === "LOW_ENGAGEMENT_FLOOR")?.severity).toBe("fail");
  });

  it("uses the lower 1.5% floor on Instagram", () => {
    const posts = [10_000, 11_000, 12_000, 9_000, 10_500].map((v) =>
      post(v, 1.7, { kind: "reel" }),
    );
    const ig = scoreCreator(snapshot(posts, { platform: "instagram" }), { now: NOW });
    expect(codes(ig.flags)).not.toContain("LOW_ENGAGEMENT_FLOOR");
    expect(ig.metrics.postsPassingLikeFloor).toBe(5);
    const yt = scoreCreator(snapshot(posts.map((p) => ({ ...p, kind: "long_form" as const }))), {
      now: NOW,
    });
    expect(codes(yt.flags)).toContain("LOW_ENGAGEMENT_FLOOR");
  });

  it("flags an outlier-inflated average and prices on the median", () => {
    const result = scoreCreator(snapshot(outlierPosts()), { now: NOW });
    expect(result.metrics.outlierRatio).toBeGreaterThan(2.5);
    expect(result.metrics.medianViews).toBe(10_200);
    expect(result.metrics.meanViews).toBeGreaterThan(60_000);
    expect(result.flags.find((f) => f.code === "OUTLIER_INFLATED_MEAN")?.severity).toBe("warn");
    expect(result.verdict).toBe("yellow");
    expect(result.metrics.fairPriceMaxUsd).toBeCloseTo(357, 2);
  });

  it("warns on a quote above a $60 CPM and fails above $100", () => {
    const posts = [10_000, 10_000, 10_000, 10_000, 10_000].map((v) => post(v, 4.5));
    const fair = scoreCreator(snapshot(posts), { now: NOW, quoteUsd: 300 });
    expect(fair.metrics.impliedCpmUsd).toBe(30);
    expect(codes(fair.flags)).not.toContain("OVERPRICED_CPM");

    const high = scoreCreator(snapshot(posts), { now: NOW, quoteUsd: 750 });
    expect(high.metrics.impliedCpmUsd).toBe(75);
    expect(high.flags.find((f) => f.code === "OVERPRICED_CPM")?.severity).toBe("warn");
    expect(high.verdict).toBe("yellow");

    const over = scoreCreator(snapshot(posts), { now: NOW, quoteUsd: 1_500 });
    expect(over.metrics.impliedCpmUsd).toBe(150);
    expect(over.flags.find((f) => f.code === "OVERPRICED_CPM")?.severity).toBe("fail");
    expect(over.verdict).toBe("red");
    expect(over.metrics.fairPriceMaxUsd).toBe(350);
  });

  it("honours a custom target CPM", () => {
    const posts = [20_000, 20_000, 20_000].map((v) => post(v, 4));
    const result = scoreCreator(snapshot(posts), { now: NOW, targetCpmUsd: 50 });
    expect(result.metrics.fairPriceMaxUsd).toBe(1_000);
  });

  it("warns when half or more of a YouTube sample is Shorts", () => {
    const posts = [
      ...[30_000, 31_000].map((v) => post(v, 4)),
      ...[90_000, 80_000, 85_000].map((v) => post(v, 4, { kind: "short" })),
    ];
    const result = scoreCreator(snapshot(posts), { now: NOW, includeShorts: true });
    expect(result.flags.find((f) => f.code === "SHORTS_DILUTION")?.severity).toBe("warn");
    expect(result.verdict).toBe("yellow");
  });

  it("scores YouTube long-form only when Shorts are mixed in and not included", () => {
    const posts = [
      ...[30_000, 31_000, 29_000].map((v) => post(v, 4)),
      ...[900_000, 800_000].map((v) => post(v, 4, { kind: "short" })),
    ];
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.metrics.medianViews).toBe(30_000);
    const withShorts = scoreCreator(snapshot(posts), { now: NOW, includeShorts: true });
    expect(withShorts.metrics.medianViews).toBe(31_000);
  });

  it("drops posts younger than 7 days when enough settled posts exist", () => {
    const posts = [
      ...[40_000, 41_000, 42_000].map((v) => post(v, 4, { ageDays: 30 })),
      post(1_000, 4, { ageDays: 1 }),
      post(1_500, 4, { ageDays: 2 }),
    ];
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.metrics.sampleCount).toBe(5);
    expect(result.metrics.settledCount).toBe(3);
    expect(result.metrics.medianViews).toBe(41_000);
  });

  it("falls back to recent posts (with a note) when too few are settled", () => {
    const posts = [5_000, 6_000, 7_000].map((v) => post(v, 4, { ageDays: 2 }));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.verdict).not.toBe("insufficient_data");
    expect(codes(result.flags)).toContain("UNSETTLED_SAMPLE");
    expect(result.metrics.settledCount).toBe(0);
  });

  it("treats posts without dates as settled", () => {
    const posts = [10_000, 11_000, 12_000].map((v) => post(v, 4, { ageDays: null }));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.metrics.settledCount).toBe(3);
    expect(codes(result.flags)).not.toContain("UNSETTLED_SAMPLE");
  });

  it("returns insufficient_data with fewer than 3 posts with views", () => {
    const posts = [post(10_000, 4), { ...post(0, 0), views: undefined, likes: undefined }];
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(result.verdict).toBe("insufficient_data");
    expect(result.score).toBe(0);
    expect(codes(result.flags)).toContain("INSUFFICIENT_DATA");
  });

  it("notes hidden likes instead of judging engagement", () => {
    const posts = [10_000, 11_000, 12_000].map((v) => ({ ...post(v, 4), likes: undefined }));
    const result = scoreCreator(snapshot(posts), { now: NOW });
    expect(codes(result.flags)).toContain("NO_LIKE_DATA");
    expect(result.metrics.medianLikeRatePct).toBeUndefined();
  });

  it("builds a report that satisfies the frozen AuditReport schema", () => {
    const report = buildReport(snapshot(healthyPosts()), "local", { now: NOW, quoteUsd: 900 });
    expect(AuditReportSchema.safeParse(report).success).toBe(true);
    expect(report.source).toEqual({
      provider: "local",
      fetchedAt: NOW.toISOString(),
      schemaVersion: 1,
    });
    expect(report.quoteUsd).toBe(900);
  });
});
