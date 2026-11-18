import { describe, expect, it } from "vitest";

import {
  DEFAULT_INITIAL_INVESTMENT_YEN,
  DEFAULT_INVESTMENT_UNIT_YEN,
  DEFAULT_YEN_PER_BALL,
  SessionStats,
} from "../../src/core/stats/sessionStats";
import type { RushSessionResult } from "../../src/core/types";

function clock(start = 1_700_000_000_000) {
  let current = start;
  return {
    now: () => current,
    advance: (milliseconds: number) => {
      current += milliseconds;
      return current;
    },
  };
}

function rushSession(overrides: Partial<RushSessionResult> = {}): RushSessionResult {
  return {
    sequence: 1,
    startedAt: 1_000,
    endedAt: 2_000,
    jackpotCount: 0,
    payoutBalls: 0,
    finalStreak: 0,
    ...overrides,
  };
}

describe("SessionStats", () => {
  it("starts with the configured investment converted into balls", () => {
    const stats = new SessionStats({ now: () => 1_000 });

    expect(stats.metrics()).toMatchObject({
      investedYen: DEFAULT_INITIAL_INVESTMENT_YEN,
      purchasedBalls: DEFAULT_INITIAL_INVESTMENT_YEN / DEFAULT_YEN_PER_BALL,
      currentBalls: DEFAULT_INITIAL_INVESTMENT_YEN / DEFAULT_YEN_PER_BALL,
      payoutBalls: 0,
      launchedBalls: 0,
      differenceBalls: 0,
      balanceYen: 0,
      jackpotCount: 0,
      rushEntries: 0,
      rushEnds: 0,
      rushJackpots: 0,
      averageRushJackpots: 0,
      rushContinuationRatePercent: null,
    });
    expect(stats.snapshot().balanceHistory).toHaveLength(1);
    expect(stats.snapshot().version).toBe(2);
  });

  it("deducts launched balls and records the balance drop", () => {
    const testClock = clock();
    const stats = new SessionStats({ now: testClock.now, initialInvestmentYen: 3000 });

    stats.recordLaunch();
    testClock.advance(6000);
    stats.recordLaunch(9);

    expect(stats.metrics()).toMatchObject({
      launchedBalls: 10,
      currentBalls: 740,
      differenceBalls: -10,
      balanceYen: -10 * DEFAULT_YEN_PER_BALL,
    });
    expect(stats.snapshot().balanceHistory).toHaveLength(2);
  });

  it("starts with no balls until the player invests", () => {
    const stats = new SessionStats({ now: () => 1_000 });

    expect(stats.metrics()).toMatchObject({
      investedYen: 0,
      purchasedBalls: 0,
      currentBalls: 0,
      differenceBalls: 0,
      balanceYen: 0,
    });

    stats.addInvestment();

    expect(stats.metrics()).toMatchObject({
      investedYen: DEFAULT_INVESTMENT_UNIT_YEN,
      purchasedBalls: DEFAULT_INVESTMENT_UNIT_YEN / DEFAULT_YEN_PER_BALL,
      currentBalls: DEFAULT_INVESTMENT_UNIT_YEN / DEFAULT_YEN_PER_BALL,
    });
  });

  it("credits returned RUSH balls without inflating the payout total", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    stats.recordLaunch();
    stats.recordReturn();

    expect(stats.metrics()).toMatchObject({
      launchedBalls: 1,
      returnedBalls: 1,
      payoutBalls: 0,
      currentBalls: DEFAULT_INITIAL_INVESTMENT_YEN / DEFAULT_YEN_PER_BALL,
      differenceBalls: 0,
      balanceYen: 0,
    });
  });

  it("restores an older v2 snapshot without a returned-ball counter", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    stats.recordLaunch(3);
    const { returnedBalls, ...legacySnapshot } = stats.snapshot();
    expect(returnedBalls).toBe(0);

    const restored = SessionStats.fromSnapshot(legacySnapshot);

    expect(restored.metrics().returnedBalls).toBe(0);
    expect(restored.metrics().launchedBalls).toBe(3);
    expect(restored.metrics().currentBalls).toBe(
      Math.max(0, DEFAULT_INITIAL_INVESTMENT_YEN / DEFAULT_YEN_PER_BALL - 3),
    );
  });

  it("adds investment in the configured unit without changing profit", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    const before = stats.metrics();

    stats.addInvestment();

    expect(stats.metrics()).toMatchObject({
      investedYen: before.investedYen + DEFAULT_INVESTMENT_UNIT_YEN,
      currentBalls: before.currentBalls + DEFAULT_INVESTMENT_UNIT_YEN / DEFAULT_YEN_PER_BALL,
      balanceYen: before.balanceYen,
    });
  });

  it("separates normal, RUSH and LUSH spins", () => {
    const stats = new SessionStats({ now: () => 1_000 });

    stats.recordSpin("normal");
    stats.recordSpin("normal");
    stats.recordSpin("rush");
    stats.recordSpin("lush");

    expect(stats.metrics()).toMatchObject({
      normalSpins: 2,
      rushSpins: 1,
      lushSpins: 1,
    });
  });

  it("records a first jackpot, its payout and history row", () => {
    const testClock = clock();
    const stats = new SessionStats({ now: testClock.now });

    const record = stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: false,
      at: testClock.now(),
    });

    expect(record).toMatchObject({
      roundCount: 10,
      payoutBalls: 1500,
      kind: "normal",
      origin: "normal",
      sequence: 1,
    });
    expect(stats.metrics()).toMatchObject({
      payoutBalls: 1500,
      firstHits: 1,
      currentStreak: 1,
      maxStreak: 1,
      jackpotCount: 1,
      balanceYen: 1500 * DEFAULT_YEN_PER_BALL,
    });
    expect(stats.snapshot().jackpots[0]).toEqual(record);
  });

  it("counts RUSH entry, RUSH jackpots and session continuation", () => {
    const stats = new SessionStats({ now: () => 1_000 });

    stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });
    stats.recordJackpot({
      sequence: 2,
      roundCount: 10,
      payoutBalls: 6000,
      origin: "rush",
    });
    stats.recordJackpot({
      sequence: 3,
      roundCount: 10,
      payoutBalls: 0,
      origin: "rush",
    });
    stats.recordRushEnd(
      rushSession({ sequence: 1, jackpotCount: 2, payoutBalls: 6000, finalStreak: 3 }),
    );

    expect(stats.metrics()).toMatchObject({
      firstHits: 1,
      rushEntries: 1,
      rushEnds: 1,
      rushJackpots: 2,
      currentStreak: 3,
      maxStreak: 3,
      maxRushStreak: 3,
      averageRushJackpots: 2,
      rushContinuationRatePercent: 100,
    });
    expect(stats.snapshot().rushSessions).toHaveLength(1);
  });

  it("counts an ended RUSH without a jackpot as a non-continuation", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });

    stats.recordRushEnd(rushSession({ sequence: 1, jackpotCount: 0 }));

    expect(stats.metrics()).toMatchObject({
      rushEntries: 1,
      rushEnds: 1,
      rushJackpots: 0,
      averageRushJackpots: 0,
      rushContinuationRatePercent: 0,
    });
  });

  it("deduplicates jackpots and RUSH sessions by their core sequence", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    const first = stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });
    const duplicate = stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    expect(stats.metrics().jackpotCount).toBe(1);
    expect(stats.metrics().payoutBalls).toBe(1500);

    expect(stats.recordRushEnd(rushSession({ sequence: 1, jackpotCount: 1 }))).not.toBeNull();
    expect(stats.recordRushEnd(rushSession({ sequence: 1, jackpotCount: 1 }))).toBeNull();
    expect(stats.metrics().rushEnds).toBe(1);
  });

  it("counts LUSH continuations and resets the streak on a first hit", () => {
    const stats = new SessionStats({ now: () => 1_000 });

    stats.recordJackpot({ sequence: 1, roundCount: 10, payoutBalls: 1500, origin: "normal" });
    stats.recordJackpot({ sequence: 2, roundCount: 10, payoutBalls: 1500, origin: "rush" });
    stats.recordJackpot({ sequence: 3, roundCount: 10, payoutBalls: 1500, origin: "lush" });
    stats.recordJackpot({ sequence: 4, roundCount: 10, payoutBalls: 1500, origin: "lush" });

    expect(stats.metrics()).toMatchObject({
      firstHits: 1,
      rushJackpots: 1,
      lushEntries: 1,
      currentStreak: 4,
      maxStreak: 4,
      jackpotCount: 4,
    });

    stats.recordJackpot({ sequence: 5, roundCount: 10, payoutBalls: 1500, origin: "normal" });

    expect(stats.metrics()).toMatchObject({
      firstHits: 2,
      currentStreak: 1,
      maxStreak: 4,
      jackpotCount: 5,
    });
  });

  it("keeps history newest-first and limits its length", () => {
    const stats = new SessionStats({ now: () => 1_000, historyLimit: 2 });

    stats.recordJackpot({ roundCount: 10, payoutBalls: 1500, at: 1 });
    stats.recordJackpot({ roundCount: 10, payoutBalls: 1500, at: 2 });
    stats.recordJackpot({ roundCount: 10, payoutBalls: 1500, at: 3 });

    const snapshot = stats.snapshot();
    expect(snapshot.jackpotCount).toBe(3);
    expect(snapshot.jackpots).toHaveLength(2);
    expect(snapshot.jackpots.map((record) => record.at)).toEqual([3, 2]);
  });

  it("samples the chart and forces a point on a jackpot", () => {
    const testClock = clock();
    const stats = new SessionStats({ now: testClock.now, chartSampleMs: 5000 });

    stats.recordLaunch();
    expect(stats.snapshot().balanceHistory).toHaveLength(1);

    testClock.advance(4999);
    stats.recordLaunch();
    expect(stats.snapshot().balanceHistory).toHaveLength(1);

    testClock.advance(1);
    stats.recordLaunch();
    expect(stats.snapshot().balanceHistory).toHaveLength(2);

    stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      at: testClock.now(),
    });
    const points = stats.snapshot().balanceHistory;
    expect(points).toHaveLength(3);
    expect(points[points.length - 1]?.balanceYen).toBeGreaterThan(0);
  });

  it("binds a session key and discards a ledger from another core seed", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    stats.bindSession("seed-a");
    stats.recordLaunch(5);

    expect(stats.snapshot().sessionKey).toBe("seed-a");

    stats.bindSession("seed-a");
    expect(stats.metrics().launchedBalls).toBe(5);

    stats.bindSession("seed-b");
    expect(stats.snapshot().sessionKey).toBe("seed-b");
    expect(stats.metrics().launchedBalls).toBe(0);
  });

  it("restores an exact snapshot and keeps counting", () => {
    const testClock = clock();
    const stats = new SessionStats({ now: testClock.now });
    stats.bindSession("resume-seed");
    stats.recordLaunch(12);
    stats.recordSpin("normal");
    stats.recordJackpot({
      sequence: 1,
      roundCount: 10,
      payoutBalls: 1500,
      origin: "normal",
      rushEntered: true,
    });
    stats.recordRushEnd(rushSession({ sequence: 1, jackpotCount: 1, payoutBalls: 6000 }));

    const restored = SessionStats.fromSnapshot(stats.snapshot(), { now: testClock.now });
    expect(restored.metrics()).toEqual(stats.metrics());
    expect(restored.snapshot()).toEqual(stats.snapshot());

    restored.recordLaunch();
    expect(restored.metrics().launchedBalls).toBe(13);
    expect(stats.metrics().launchedBalls).toBe(12);
  });

  it("resets to a fresh session", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    stats.recordLaunch(10);
    stats.recordSpin("rush");
    stats.recordJackpot({ roundCount: 10, payoutBalls: 1500, origin: "normal" });

    stats.reset();

    expect(stats.metrics()).toMatchObject({
      investedYen: DEFAULT_INITIAL_INVESTMENT_YEN,
      payoutBalls: 0,
      launchedBalls: 0,
      normalSpins: 0,
      rushSpins: 0,
      firstHits: 0,
      rushEntries: 0,
      rushEnds: 0,
      rushJackpots: 0,
      jackpotCount: 0,
    });
    expect(stats.snapshot().balanceHistory).toHaveLength(1);
  });

  it("rejects invalid input and snapshots", () => {
    const stats = new SessionStats({ now: () => 1_000 });
    expect(() => stats.recordLaunch(0)).toThrow(/positive integer/);
    expect(() => stats.addInvestment(0)).toThrow(/positive integer/);
    expect(() => stats.recordJackpot({ roundCount: -1, payoutBalls: 0 })).toThrow(
      /non-negative integer/,
    );
    expect(() =>
      SessionStats.fromSnapshot({
        ...stats.snapshot(),
        version: 1 as unknown as 2,
      }),
    ).toThrow(/snapshot version/);
  });
});