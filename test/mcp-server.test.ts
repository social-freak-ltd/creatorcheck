import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { BlockedError } from "../src/core/provider.js";
import { type McpServerOptions, createCreatorCheckServer } from "../src/mcp/server.js";
import {
  NOW,
  botFarmPosts,
  fakeProvider,
  healthyPosts,
  quietGovernor,
  snapshot,
} from "./helpers.js";

let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

async function connect(options: McpServerOptions): Promise<Client> {
  const server = createCreatorCheckServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

const local = fakeProvider("local", async (input) =>
  input.handleOrUrl.includes("botfarm")
    ? snapshot(botFarmPosts(), { handle: "botfarm" })
    : snapshot(healthyPosts(), { handle: input.handleOrUrl.replace(/^@/, ""), followers: 300_000 }),
);

function texts(result: Awaited<ReturnType<Client["callTool"]>>): string[] {
  return (result.content as { type: string; text: string }[]).map((c) => c.text);
}

describe("MCP server", () => {
  it("lists exactly the three tools", async () => {
    const c = await connect({ providers: { local }, governor: quietGovernor(), now: NOW });
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "audit_creator",
      "compare_creators",
      "estimate_sponsorship_price",
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema.properties).not.toHaveProperty("provider");
    }
  });

  it("audit_creator returns a verdict and structured report", async () => {
    const c = await connect({ providers: { local }, governor: quietGovernor(), now: NOW });
    const result = await c.callTool({
      name: "audit_creator",
      arguments: { creator: "@goodcreator" },
    });
    expect(result.isError).toBeFalsy();
    const [summary, json] = texts(result);
    expect(summary).toContain("[GREEN]");
    const report = JSON.parse(json as string);
    expect(report.verdict).toBe("green");
    expect(report.posts).toBeUndefined();
    expect(report.metrics.fairPriceMaxUsd).toBeGreaterThan(0);
  });

  it("compare_creators ranks the authentic creator above the bot farm", async () => {
    const c = await connect({ providers: { local }, governor: quietGovernor(), now: NOW });
    const result = await c.callTool({
      name: "compare_creators",
      arguments: { creators: ["@botfarm", "@goodcreator"] },
    });
    const ranked = JSON.parse(texts(result)[1] as string);
    expect(ranked.map((r: { profile: { handle: string } }) => r.profile.handle)).toEqual([
      "goodcreator",
      "botfarm",
    ]);
    expect(ranked[1].flags.map((f: { code: string }) => f.code)).toContain("VIEW_BOT_SUSPECTED");
  });

  it("estimate_sponsorship_price judges a quote", async () => {
    const c = await connect({ providers: { local }, governor: quietGovernor(), now: NOW });
    const result = await c.callTool({
      name: "estimate_sponsorship_price",
      arguments: { creator: "@goodcreator", quote_usd: 5_000, target_cpm_usd: 40 },
    });
    const estimate = JSON.parse(texts(result)[1] as string);
    expect(estimate.targetCpmUsd).toBe(40);
    expect(estimate.quoteAssessment).toBe("overpriced");
    expect(estimate.impliedCpmUsd).toBeGreaterThan(100);
    expect(estimate.bands.map((b: { cpmUsd: number }) => b.cpmUsd)).toEqual([20, 40, 60]);
  });

  it("returns blocks as tool errors with the hint, unless hints are off", async () => {
    const blockedLocal = fakeProvider("local", async () => {
      throw new BlockedError({ platform: "youtube", message: "YouTube returned 429", status: 429 });
    });
    const c = await connect({
      providers: { local: blockedLocal },
      governor: quietGovernor(),
      env: {},
    });
    const result = await c.callTool({ name: "audit_creator", arguments: { creator: "@x" } });
    expect(result.isError).toBe(true);
    expect(texts(result)[0]).toContain("BLOCKED: YouTube returned 429");
    expect(texts(result)[0]).toContain("utm_campaign=blocked-youtube");
    await c.close();

    const quiet = await connect({
      providers: { local: blockedLocal },
      governor: quietGovernor(),
      env: { CREATORCHECK_NO_HINTS: "1" },
    });
    const silent = await quiet.callTool({ name: "audit_creator", arguments: { creator: "@x" } });
    expect(texts(silent)[0]).not.toContain("socialfetch.dev");
  });
});
