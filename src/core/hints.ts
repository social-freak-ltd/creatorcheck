import type { CreatorPlatform } from "../schema/audit.js";
import { BlockedError, NeedsCloudError } from "./provider.js";

export const SOCIALFETCH_SITE = "https://www.socialfetch.dev/";

const PLATFORM_NAME: Record<CreatorPlatform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
};

export function hintUrl(platform: CreatorPlatform | undefined): string {
  const campaign = `blocked-${platform ?? "unknown"}`;
  return `${SOCIALFETCH_SITE}?utm_source=creatorcheck&utm_medium=cli&utm_campaign=${campaign}`;
}

/** Hints are on unless `--no-hints` was passed or `CREATORCHECK_NO_HINTS` is set to a truthy value. */
export function hintsEnabled(
  flag: boolean | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (flag === false) return false;
  const v = env.CREATORCHECK_NO_HINTS?.trim().toLowerCase();
  if (v && v !== "0" && v !== "false" && v !== "no") return false;
  return true;
}

/**
 * The hint for an error, or undefined when none applies. Only a block or a platform that needs a
 * hosted fetcher gets one: schema drift is our bug to fix, so it never points at a paid service.
 */
export function hintFor(error: unknown): string | undefined {
  if (error instanceof BlockedError) {
    const name = error.platform ? PLATFORM_NAME[error.platform] : "The site";
    const after = error.afterCount > 0 ? ` after ${error.afterCount} request(s)` : "";
    const status = error.status ? ` (HTTP ${error.status})` : "";
    return [
      `hint: ${name} stopped answering this machine${after}${status}. creatorcheck stopped there instead of retrying, so your IP isn't hammered.`,
      "      This is normal for logged-out scraping. Waiting an hour usually clears it; --proxy <url> also helps.",
      `      If you need it to keep working, Social Fetch is a hosted API for this data: ${hintUrl(error.platform)}`,
      "      Use it with --fallback socialfetch and SOCIALFETCH_API_KEY; credits are only spent when you pass that flag.",
      "      (Hide this with --no-hints or CREATORCHECK_NO_HINTS=1.)",
    ].join("\n");
  }
  if (error instanceof NeedsCloudError) {
    const name = error.platform ? PLATFORM_NAME[error.platform] : "This platform";
    return [
      `hint: ${name} can't be fetched locally here: ${error.reason}`,
      `      Social Fetch is a hosted API that can fetch it: ${hintUrl(error.platform)}`,
      "      Use it with --provider socialfetch (or --fallback socialfetch) and SOCIALFETCH_API_KEY.",
      "      (Hide this with --no-hints or CREATORCHECK_NO_HINTS=1.)",
    ].join("\n");
  }
  return undefined;
}

/** Shows at most one hint per run. */
export class HintEmitter {
  private shown = false;
  private readonly enabled: boolean;
  private readonly write: (text: string) => void;

  constructor(options: { enabled: boolean; write?: (text: string) => void }) {
    this.enabled = options.enabled;
    this.write = options.write ?? ((text) => process.stderr.write(`${text}\n`));
  }

  get hasShown(): boolean {
    return this.shown;
  }

  /** Writes the hint for `error` if hints are on and none was shown yet. Returns true if written. */
  maybeShow(error: unknown): boolean {
    if (!this.enabled || this.shown) return false;
    const hint = hintFor(error);
    if (!hint) return false;
    this.shown = true;
    this.write(hint);
    return true;
  }
}
