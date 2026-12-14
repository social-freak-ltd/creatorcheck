import { defineCommand } from "citty";
import { loadLocalProvider } from "../core/load-local.js";
import type { SupportInfo } from "../core/provider.js";
import { type CreatorPlatform, CreatorPlatformSchema } from "../schema/audit.js";

export interface PlatformRow {
  platform: CreatorPlatform;
  local: SupportInfo;
  socialfetch: SupportInfo;
}

export async function platformRows(): Promise<PlatformRow[]> {
  const local = await loadLocalProvider();
  return CreatorPlatformSchema.options.map((platform) => ({
    platform,
    local: local?.supports(platform) ?? {
      level: "cloud-only",
      reason: "No local provider in this build.",
    },
    socialfetch: {
      level: "yes",
      reason: "Hosted API with --provider socialfetch; spends credits.",
    },
  }));
}

export const platformsCommand = defineCommand({
  meta: {
    name: "platforms",
    description: "Show which platforms work locally and which need Social Fetch",
  },
  args: {
    json: { type: "boolean", description: "Print JSON" },
  },
  async run({ args }) {
    const rows = await platformRows();
    if (args.json || !process.stdout.isTTY) {
      process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
      return;
    }
    for (const row of rows) {
      process.stdout.write(
        `${row.platform.padEnd(10)} local: ${row.local.level.padEnd(10)} ${row.local.reason}${row.local.localNote ? ` (${row.local.localNote})` : ""}\n`,
      );
    }
    process.stdout.write(
      "\nAll three also work with --provider socialfetch (SOCIALFETCH_API_KEY).\n",
    );
  },
});
