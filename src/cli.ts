#!/usr/bin/env node
import { defineCommand, runMain } from "citty";
import { auditCommand } from "./commands/audit.js";
import { batchCommand } from "./commands/batch.js";
import { compareCommand } from "./commands/compare.js";
import { doctorCommand } from "./commands/doctor.js";
import { mcpCommand } from "./commands/mcp.js";
import { platformsCommand } from "./commands/platforms.js";
import { CREATORCHECK_VERSION } from "./providers/socialfetch/index.js";

const main = defineCommand({
  meta: {
    name: "creatorcheck",
    version: CREATORCHECK_VERSION,
    description:
      "Audit YouTube, TikTok and Instagram creators for view bots, fake engagement and overpriced sponsorships. Free and local; no API key.",
  },
  subCommands: {
    audit: auditCommand,
    batch: batchCommand,
    compare: compareCommand,
    doctor: doctorCommand,
    platforms: platformsCommand,
    mcp: mcpCommand,
  },
});

runMain(main);
