import { describe, expect, it } from "vitest";
import { Governor } from "../src/core/governor.js";
import { BlockedError } from "../src/core/provider.js";

describe("Governor", () => {
  it("spaces jobs on one key and leaves other keys alone", async () => {
    let clock = 0;
    const waits: number[] = [];
    const governor = new Governor({
      minSpacingMs: 1_000,
      jitterMs: 0,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await governor.run("youtube", async () => 1);
    await governor.run("youtube", async () => 2);
    await governor.run("tiktok", async () => 3);
    expect(waits).toEqual([1_000]);
  });

  it("stops sending on a key after its first block", async () => {
    const governor = new Governor({ minSpacingMs: 0, jitterMs: 0, sleep: async () => {} });
    let sent = 0;
    const job = async () => {
      sent++;
      throw new BlockedError({ platform: "instagram", message: "login wall", status: 401 });
    };
    await expect(governor.run("instagram", job)).rejects.toBeInstanceOf(BlockedError);
    await expect(governor.run("instagram", job)).rejects.toBeInstanceOf(BlockedError);
    expect(sent).toBe(1);
    expect(governor.blockedFor("instagram")?.status).toBe(401);
    await expect(governor.run("youtube", async () => "ok")).resolves.toBe("ok");
  });
});
