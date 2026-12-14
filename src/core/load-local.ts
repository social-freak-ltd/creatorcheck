import type { Provider } from "./provider.js";

interface LocalProviderModule {
  createLocalProvider?: () => Provider;
}

let cached: Promise<Provider | undefined> | undefined;

function isModuleNotFound(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND";
}

/**
 * Load the local (no API key) provider. It lives in `src/providers/local/` and is loaded lazily so
 * the cloud-only paths (and the library import) never pay for the scraper code. Resolves to
 * undefined when this build has no local provider.
 */
export function loadLocalProvider(): Promise<Provider | undefined> {
  if (!cached) {
    cached = (async () => {
      try {
        const mod = (await import("../providers/local/index.js" as string)) as LocalProviderModule;
        return typeof mod.createLocalProvider === "function"
          ? mod.createLocalProvider()
          : undefined;
      } catch (error) {
        if (isModuleNotFound(error)) return undefined;
        throw error;
      }
    })();
  }
  return cached;
}
