import { defineCommand } from "citty";
import { fail } from "./shared.js";

export const mcpCommand = defineCommand({
  meta: {
    name: "mcp",
    description: "Run creatorcheck as an MCP server over stdio for AI agents",
  },
  args: {
    provider: {
      type: "string",
      description: "local (default) | socialfetch: provider the MCP tools use",
    },
    fallback: {
      type: "string",
      description: "none (default) | socialfetch: use Social Fetch when local is blocked",
    },
  },
  async run({ args }) {
    try {
      const { runStdioServer } = await import("../mcp/server.js");
      const provider = args.provider === "socialfetch" ? "socialfetch" : "local";
      const fallback = args.fallback === "socialfetch" ? "socialfetch" : "none";
      await runStdioServer({ provider, fallback });
    } catch (error) {
      fail(error);
    }
  },
});
