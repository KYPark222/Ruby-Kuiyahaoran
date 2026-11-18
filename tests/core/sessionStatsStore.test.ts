import { afterEach, describe, expect, it, vi } from "vitest";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function installFakeWindow(storage: Storage): void {
  vi.stubGlobal("window", {
    location: { href: "http://localhost/" },
    sessionStorage: storage,
  });
}

describe("session stats browser store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("persists the ledger and restores it after a reload", async () => {
    const storage = new MemoryStorage();
    installFakeWindow(storage);

    const { PachinkoSessionStats } = await import("../../src/integration/sessionStatsStore");
    PachinkoSessionStats.bindSession("store-seed");
    expect(PachinkoSessionStats.metrics().currentBalls).toBe(0);

    PachinkoSessionStats.recordLaunch(10);
    PachinkoSessionStats.recordSpin("normal");
    PachinkoSessionStats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });
    PachinkoSessionStats.recordSpin("rush");
    PachinkoSessionStats.recordReturn(4);
    PachinkoSessionStats.recordRushEnd({
      sequence: 1,
      startedAt: 1_000,
      endedAt: 2_000,
      jackpotCount: 1,
      payoutBalls: 1500,
      finalStreak: 2,
    });

    expect(storage.getItem("pachinko:session-stats:v2")).toContain("balanceHistory");

    vi.resetModules();
    const reloaded = await import("../../src/integration/sessionStatsStore");
    expect(reloaded.PachinkoSessionStats.metrics()).toMatchObject({
      launchedBalls: 10,
      returnedBalls: 4,
      normalSpins: 1,
      rushSpins: 1,
      payoutBalls: 1500,
      jackpotCount: 1,
      rushEntries: 1,
      rushEnds: 1,
      rushJackpots: 0,
    });
    expect(reloaded.PachinkoSessionStats.snapshot().sessionKey).toBe("store-seed");
  });

  it("discards the ledger when the core seed changes", async () => {
    const storage = new MemoryStorage();
    installFakeWindow(storage);

    const { PachinkoSessionStats } = await import("../../src/integration/sessionStatsStore");
    PachinkoSessionStats.bindSession("seed-a");
    PachinkoSessionStats.recordLaunch(3);

    const snapshot = PachinkoSessionStats.bindSession("seed-b");

    expect(snapshot.sessionKey).toBe("seed-b");
    expect(PachinkoSessionStats.metrics().launchedBalls).toBe(0);
  });

  it("deduplicates resolutions and RUSH sessions", async () => {
    const storage = new MemoryStorage();
    installFakeWindow(storage);

    const { PachinkoSessionStats } = await import("../../src/integration/sessionStatsStore");
    const input = {
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal" as const,
      rushEntered: true,
    };

    expect(PachinkoSessionStats.recordJackpot(input)).not.toBeNull();
    expect(PachinkoSessionStats.recordJackpot(input)).toBeNull();

    const session = {
      sequence: 1,
      startedAt: 1_000,
      endedAt: 2_000,
      jackpotCount: 0,
      payoutBalls: 0,
      finalStreak: 1,
    };
    expect(PachinkoSessionStats.recordRushEnd(session)).not.toBeNull();
    expect(PachinkoSessionStats.recordRushEnd(session)).toBeNull();
    expect(PachinkoSessionStats.metrics().jackpotCount).toBe(1);
    expect(PachinkoSessionStats.metrics().rushEnds).toBe(1);
  });

  it("clears persisted stats on reset, including v1", async () => {
    const storage = new MemoryStorage();
    storage.setItem("pachinko:session-stats:v1", "{}");
    installFakeWindow(storage);

    const { PachinkoSessionStats } = await import("../../src/integration/sessionStatsStore");
    PachinkoSessionStats.recordLaunch(3);
    expect(storage.getItem("pachinko:session-stats:v2")).not.toBeNull();
    expect(storage.getItem("pachinko:session-stats:v1")).toBeNull();

    PachinkoSessionStats.clear();

    expect(storage.getItem("pachinko:session-stats:v2")).toBeNull();
    expect(PachinkoSessionStats.metrics().launchedBalls).toBe(0);
  });
});