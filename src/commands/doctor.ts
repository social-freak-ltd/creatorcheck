import { defineCommand } from "citty";
import { loadLocalProvider } from "../core/load-local.js";
import type { DoctorResult, RunCtx } from "../core/provider.js";
import { createSocialFetchProvider } from "../providers/socialfetch/index.js";
import { type CreatorPlatform, CreatorPlatformSchema } from "../schema/audit.js";
import { fail, parsePlatform } from "./shared.js";

export const doctorCommand = defineCommand({
  meta: {
    name: "doctor",
    description: "Check that each platform is reachable from this machine (spends no credits)",
  },
  args: {
    platform: { type: "string", alias: "p", description: "Only check this platform" },
    provider: {
      type: "string",
      description: "local (default) | socialfetch: check the hosted API instead",
    },
    proxy: { type: "string", description: "HTTP(S) proxy URL for local checks" },
    json: { type: "boolean", description: "Print JSON" },
  },
  async run({ args }) {
    try {
      const only = parsePlatform(typeof args.platform === "string" ? args.platform : undefined);
      const platforms: CreatorPlatform[] = only ? [only] : [...CreatorPlatformSchema.options];
      const useCloud = args.provider === "socialfetch";
      const provider = useCloud ? createSocialFetchProvider() : await loadLocalProvider();
      const ctx: RunCtx = {
        proxyUrl: typeof args.proxy === "string" ? args.proxy : undefined,
        // doctor never spends credits; the key is only reported as present or missing.
        apiKey: useCloud ? process.env.SOCIALFETCH_API_KEY : undefined,
      };
      const results: DoctorResult[] = [];
      for (const platform of platforms) {
        if (!provider?.doctor) {
          results.push({
            platform,
            reachable: false,
            latencyMs: 0,
            detail: provider
              ? "This provider has no health check."
              : "No local provider in this build.",
          });
          continue;
        }
        results.push(await provider.doctor(platform, ctx));
        if (useCloud) break; // one request answers for the API as a whole
      }
      if (args.json || !process.stdout.isTTY) {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
      } else {
        for (const r of results) {
          const mark = r.reachable ? "ok  " : "FAIL";
          process.stdout.write(
            `${mark} ${r.platform.padEnd(10)} ${String(r.status ?? "-").padEnd(4)} ${String(r.latencyMs).padStart(5)} ms  ${r.detail}\n`,
          );
        }
      }
      if (results.some((r) => !r.reachable)) process.exitCode = 1;
    } catch (error) {
      fail(error);
    }
  },
});
