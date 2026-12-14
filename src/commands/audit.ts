import { defineCommand } from "citty";
import { auditCreator } from "../core/run.js";
import { auditArgs, fail, invalid, parseRunArgs, printOutcomes } from "./shared.js";

export const auditCommand = defineCommand({
  meta: {
    name: "audit",
    description: "Audit one creator for view bots, weak engagement and overpricing",
  },
  args: {
    creator: {
      type: "positional",
      description: "@handle, channel id or YouTube/TikTok/Instagram profile URL",
      required: true,
    },
    ...auditArgs,
  },
  async run({ args }) {
    try {
      const creator = typeof args.creator === "string" ? args.creator : "";
      if (!creator.trim()) throw invalid("Pass a creator: creatorcheck audit @handle");
      const parsed = parseRunArgs(args);
      const report = await auditCreator(creator, parsed.options);
      printOutcomes([{ input: creator, platform: report.profile.platform, report }], parsed);
      if (report.verdict === "red") process.exitCode = 2;
    } catch (error) {
      fail(error);
    }
  },
});
