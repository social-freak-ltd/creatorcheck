import type { CreatorPlatform } from "../schema/audit.js";
import { BlockedError } from "./provider.js";

export interface GovernorOptions {
  /** Minimum gap between two jobs on the same key (host or platform). Default 2500 ms. */
  minSpacingMs?: number;
  /** Random extra wait added to each gap, so requests don't tick like a metronome. Default 750 ms. */
  jitterMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Polite per-host pacing with stop-on-first-block.
 *
 * Jobs that share a key run one after another with at least `minSpacingMs` (+ jitter) between
 * starts. Once a job on a key throws `BlockedError`, every later job on that key fails fast with
 * the same error and sends nothing: a blocked home IP is never hammered.
 */
export class Governor {
  private readonly minSpacingMs: number;
  private readonly jitterMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly lastStart = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly blocked = new Map<string, BlockedError>();

  constructor(options: GovernorOptions = {}) {
    this.minSpacingMs = options.minSpacingMs ?? 2500;
    this.jitterMs = options.jitterMs ?? 750;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  /** The block recorded for `key`, if any. */
  blockedFor(key: string): BlockedError | undefined {
    return this.blocked.get(key);
  }

  /** Record a block seen outside `run` (for example by a provider that paces itself). */
  markBlocked(key: string, error: BlockedError): void {
    if (!this.blocked.has(key)) this.blocked.set(key, error);
  }

  run<T>(key: string, job: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const next = previous.then(
      () => this.execute(key, job),
      () => this.execute(key, job),
    );
    this.queues.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  }

  private async execute<T>(key: string, job: () => Promise<T>): Promise<T> {
    const existing = this.blocked.get(key);
    if (existing) throw existing;
    const last = this.lastStart.get(key);
    if (last !== undefined) {
      const gap = this.minSpacingMs + Math.floor(this.random() * this.jitterMs);
      const wait = last + gap - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastStart.set(key, this.now());
    try {
      return await job();
    } catch (error) {
      if (error instanceof BlockedError) this.markBlocked(key, error);
      throw error;
    }
  }
}

/** Governor key for a platform's local scraping (one queue per site). */
export function platformKey(platform: CreatorPlatform): string {
  return `local:${platform}`;
}
