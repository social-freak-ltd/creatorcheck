import { defineCommand } from "citty";
import { compareCreators } from "../core/run.js";
import { auditArgs, exitCodeFor, fail, invalid, parseRunArgs, printOutcomes } from "./shared.js";

export const compareCommand = defineCommand({
  meta: {
    name: "compare",
    description: "Compare 2–10 creators side by side, best first",
  },
  args: {
    creators: {
      type: "positional",
      description: "2–10 @handles or profile URLs",
      required: true,
    },
    ...auditArgs,
  },
  async run({ args }) {
    try {
      const creators = args._.filter((c) => typeof c === "string" && c.trim() !== "");
      if (creators.length < 2 || creators.length > 10) {
        throw invalid("compare takes between 2 and 10 creators: creatorcheck compare @a @b");
      }
      const parsed = parseRunArgs(args);
      const outcomes = await compareCreators(creators, parsed.options);
      printOutcomes(outcomes, parsed);
      process.exitCode = exitCodeFor(outcomes);
    } catch (error) {
      fail(error);
    }
  },
});
