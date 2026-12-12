import { describe, expect, it, vi } from "vitest";

import { GameEngine } from "../../src/core/game/gameEngine";
import { SeededRandom } from "../../src/core/rng/seededRandom";
import {
  getOriginalMachineSpec,
  parseMachineSpec,
  type MachineSpec,
} from "../../src/core/specs/schema";

const NOW = 1_700_000_000_000;
const originalSpec = getOriginalMachineSpec();

function specWith(overrides: {
  normal?: { jackpotNumerator: number; jackpotDenominator: number };
  rush?: { jackpotNumerator: number; jackpotDenominator: number };
  entryRate?: { numerator: number; denominator: number } | null;
  spins?: number;
  chancePayouts?: { success: number; miss: number };
  payouts?: readonly { balls: number; weight: number }[];
}): MachineSpec {
  const base = originalSpec;
  return parseMachineSpec({
    ...base,
    lottery: {
      normal: overrides.normal ?? base.lottery.normal,
      rush: overrides.rush ?? base.lottery.rush,
    },
    states: {
      st: {
        enabled: overrides.entryRate != null,
        spins: overrides.spins ?? base.states.st.spins,
        entryRate: overrides.entryRate ?? null,
        chancePayouts: overrides.chancePayouts ?? base.states.st.chancePayouts,
        payouts: overrides.payouts ?? base.states.st.payouts,
      },
      lush: base.states.lush,
    },
  });
}

const halfNormalSpec = specWith({ normal: { jackpotNumerator: 1, jackpotDenominator: 2 } });

function findSeed(seedMatches: (seed: string) => boolean): string {
  for (let index = 0; index < 5000; index += 1) {
    const seed = `engine-seed-${index}`;
    if (seedMatches(seed)) return seed;
  }
  throw new Error("could not find a deterministic seed");
}

/**
 * Build an engine that has just entered RUSH. The normal draw is 1/2 and the
 * RUSH entry rate is 1/1, so a seed whose first draw is a jackpot is enough.
 */
function createRushEngine(options: {
  spec: MachineSpec;
  extraBallId?: string;
}): GameEngine {
  const seed = findSeed(
    (candidate) =>
      new SeededRandom(candidate).chance(
        options.spec.lottery.normal.jackpotNumerator,
        options.spec.lottery.normal.jackpotDenominator,
      ),
  );
  const engine = new GameEngine({ spec: options.spec, seed, now: () => NOW });
  const entry = engine.handleEntry({ ballId: "jackpot-entry" });
  if (!entry.accepted || entry.draw.outcome !== "jackpot") {
    throw new Error("expected the first draw to be a jackpot");
  }
  if (options.extraBallId) engine.handleEntry({ ballId: options.extraBallId });
  engine.consumeHold();
  engine.finishJackpot();
  if (engine.phase !== "rush") throw new Error("expected RUSH to start");
  return engine;
}

const rushEnabledSpec = specWith({
  normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
  rush: { jackpotNumerator: 1, jackpotDenominator: 2 },
  entryRate: { numerator: 1, denominator: 1 },
  spins: 3,
});

const rushPayoutSpec = specWith({
  normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
  rush: { jackpotNumerator: 1, jackpotDenominator: 2 },
  entryRate: { numerator: 1, denominator: 1 },
  spins: 3,
  payouts: [{ balls: 6000, weight: 100 }],
});

function createEngineWithRushOutcome(
  outcome: "jackpot" | "miss",
  spec: MachineSpec = rushEnabledSpec,
): {
  engine: GameEngine;
  result: NonNullable<ReturnType<GameEngine["consumeRushHold"]>>;
} {
  for (let index = 0; index < 5000; index += 1) {
    const seed = `rush-outcome-${index}`;
    const rng = new SeededRandom(seed);
    if (!rng.chance(spec.lottery.normal.jackpotNumerator, spec.lottery.normal.jackpotDenominator)) {
      continue;
    }
    const engine = new GameEngine({ spec, seed, now: () => NOW });
    const entry = engine.handleEntry({ ballId: "jackpot-entry" });
    if (!entry.accepted || entry.draw.outcome !== "jackpot") continue;
    engine.consumeHold();
    engine.finishJackpot();
    if (engine.phase !== "rush") continue;
    const holdEntry = engine.handleRushEntry({ ballId: "right-1" });
    if (!holdEntry?.accepted) continue;
    const result = engine.consumeRushHold();
    if (result?.outcome === outcome) return { engine, result };
  }
  throw new Error(`could not find a RUSH ${outcome} seed`);
}

describe("GameEngine", () => {
  it("draws once at entry and stores the result on the hold", () => {
    const engine = new GameEngine({
      spec: originalSpec,
      seed: "entry",
      now: () => NOW,
    });

    const result = engine.handleEntry({ ballId: "ball-1" });

    expect(result.accepted).toBe(true);
    if (!result.accepted) throw new Error("expected entry");
    expect(engine.drawCount).toBe(1);
    expect(result.draw.drawSequence).toBe(1);
    expect(result.entry.draw).toEqual(result.draw);
    expect(engine.holdCount).toBe(1);
  });

  it("does not draw for duplicate entry events", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "duplicate" });

    engine.handleEntry({ ballId: "ball-1" });
    const duplicate = engine.handleEntry({ ballId: "ball-1" });

    expect(duplicate).toEqual({
      accepted: false,
      duplicate: true,
      full: false,
      phase: false,
      holdCount: 1,
    });
    expect(engine.drawCount).toBe(1);
  });

  it("does not draw when the hold queue is full", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "full" });
    for (let index = 0; index < 4; index += 1) {
      engine.handleEntry({ ballId: `ball-${index}` });
    }

    const rejected = engine.handleEntry({ ballId: "ball-5" });

    expect(rejected).toEqual({
      accepted: false,
      duplicate: false,
      full: true,
      phase: false,
      holdCount: 4,
    });
    expect(engine.drawCount).toBe(4);
  });

  it("returns the stored draw on consume without redrawing", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "consume" });
    const entry = engine.handleEntry({ ballId: "ball-1" });
    if (!entry.accepted) throw new Error("expected entry");

    const consumed = engine.consumeHold();

    expect(consumed.consumed).toBe(true);
    expect(consumed.hold?.id).toBe(entry.entry.id);
    expect(consumed.hold?.draw).toEqual(entry.entry.draw);
    expect(engine.drawCount).toBe(1);
    expect(engine.holdCount).toBe(0);
  });

  it("consumes multiple holds in FIFO order", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "fifo" });
    for (const ballId of ["a", "b", "c"]) {
      engine.handleEntry({ ballId });
    }

    expect(engine.consumeHold().hold?.ballId).toBe("a");
    expect(engine.consumeHold().hold?.ballId).toBe("b");
    expect(engine.consumeHold().hold?.ballId).toBe("c");
    expect(engine.consumeHold().consumed).toBe(false);
  });

  it("produces the same results for the same seed", () => {
    // Hold colors are intentionally drawn from Math.random (presentation only),
    // so pin it to make the full engine result deterministic.
    const random = vi.spyOn(Math, "random").mockReturnValue(0.42);
    try {
      const play = (seed: string) => {
        const engine = new GameEngine({ spec: originalSpec, seed, now: () => NOW });
        const entries = [0, 1, 2, 3].map((index) => engine.handleEntry({ ballId: `ball-${index}` }));
        const consumed = engine.consumeHold();
        return { entries, consumed, drawCount: engine.drawCount };
      };

      expect(play("replay-seed")).toEqual(play("replay-seed"));
    } finally {
      random.mockRestore();
    }
  });

  it("restores holds, draw results and duplicate history from a snapshot", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "resume" });
    const first = engine.handleEntry({ ballId: "ball-1" });
    const second = engine.handleEntry({ ballId: "ball-2" });
    if (!first.accepted || !second.accepted) throw new Error("expected entries");

    const restored = GameEngine.fromSnapshot(engine.snapshot(), { spec: originalSpec });

    expect(restored.seed).toBe("resume");
    expect(restored.holdCount).toBe(2);
    expect(restored.drawCount).toBe(2);
    expect(restored.consumeHold().hold?.draw).toEqual(first.entry.draw);
    expect(restored.handleEntry({ ballId: "ball-1" }).accepted).toBe(false);
  });

  it("stores the drawn jackpot result until the presentation finishes", () => {
    const seed = findSeed((candidate) => new SeededRandom(candidate).chance(1, 2));
    const engine = new GameEngine({ spec: halfNormalSpec, seed, now: () => NOW });

    const entry = engine.handleEntry({ ballId: "jackpot-ball" });
    if (!entry.accepted) throw new Error("expected entry");
    expect(entry.draw.outcome).toBe("jackpot");

    engine.consumeHold();

    expect(engine.phase).toBe("jackpot");
    expect(engine.jackpotCount).toBe(0);
    expect(engine.pendingJackpot).toMatchObject({
      origin: "normal",
      payoutBalls: originalSpec.payout.jackpotBalls,
      rushEntered: false,
      sequence: 1,
    });
    expect(engine.drawCount).toBe(1);

    const resolution = engine.finishJackpot();

    expect(resolution?.sequence).toBe(1);
    expect(engine.phase).toBe("normal");
    expect(engine.jackpotCount).toBe(1);
    expect(engine.totalPayoutBalls).toBe(originalSpec.payout.jackpotBalls);
    expect(engine.lastResolution).toMatchObject({ sequence: 1, rushEntered: false });
    expect(engine.finishJackpot()).toBeNull();
  });

  it("pays the RUSH CHANCE success reward and enters RUSH", () => {
    const spec = specWith({
      normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
      entryRate: { numerator: 1, denominator: 1 },
      spins: 3,
      chancePayouts: { success: 10500, miss: 500 },
    });
    const engine = createRushEngine({ spec });

    expect(engine.phase).toBe("rush");
    expect(engine.lastResolution).toMatchObject({
      origin: "normal",
      payoutBalls: 10500,
      rushEntered: true,
      stSpinsRemaining: 3,
    });
    expect(engine.totalPayoutBalls).toBe(10500);
  });

  it("pays the RUSH CHANCE miss reward and returns to normal", () => {
    const spec = specWith({
      normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
      entryRate: { numerator: 0, denominator: 1 },
      chancePayouts: { success: 10500, miss: 500 },
    });
    const seed = findSeed((candidate) => new SeededRandom(candidate).chance(1, 2));
    const engine = new GameEngine({ spec, seed, now: () => NOW });

    engine.handleEntry({ ballId: "chance-miss" });
    engine.consumeHold();

    expect(engine.pendingJackpot).toMatchObject({
      origin: "normal",
      payoutBalls: 500,
      rushEntered: false,
    });

    const resolution = engine.finishJackpot();
    expect(resolution).toMatchObject({
      payoutBalls: 500,
      rushEntered: false,
      stSpinsRemaining: 0,
    });
    expect(engine.phase).toBe("normal");
    expect(engine.totalPayoutBalls).toBe(500);
  });

  it("enters RUSH when the normal jackpot's stored entry draw wins", () => {
    const engine = createRushEngine({ spec: rushEnabledSpec });

    expect(engine.phase).toBe("rush");
    expect(engine.rushState).toMatchObject({ spinsRemaining: 3, entryCount: 1 });
    expect(engine.lastResolution?.rushEntered).toBe(true);
  });

  it("freezes normal holds during RUSH and rejects heso entries", () => {
    const engine = createRushEngine({ spec: rushEnabledSpec, extraBallId: "frozen-hold" });

    // The LCD shows the RUSH hold queue during RUSH, so the frozen normal hold
    // is not counted by holdCount even though it is still stored.
    expect(engine.holdCount).toBe(0);
    expect(engine.activeHoldCount).toBe(0);
    expect(engine.consumeHold()).toEqual({ consumed: false, holdCount: 1, reason: "phase" });

    const rejected = engine.handleEntry({ ballId: "new-heso-entry" });
    expect(rejected).toMatchObject({ accepted: false, phase: true, holdCount: 1 });
    // the jackpot draw, the frozen hold's draw and the RUSH entry decision
    expect(engine.drawCount).toBe(3);
  });

  it("resolves a right-side RUSH miss and consumes exactly one ST spin", () => {
    const { engine, result } = createEngineWithRushOutcome("miss");

    expect(result.outcome).toBe("miss");
    expect(result.spinsRemaining).toBe(2);
    expect(result.rushEnded).toBe(false);
    expect(engine.rushState?.spinsRemaining).toBe(2);
  });

  it("ends RUSH when the last spin is a miss and keeps the session summary", () => {
    const spec = specWith({
      normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
      rush: { jackpotNumerator: 1, jackpotDenominator: 2 },
      entryRate: { numerator: 1, denominator: 1 },
      spins: 1,
    });
    const { engine, result } = createEngineWithRushOutcome("miss", spec);

    expect(result.rushEnded).toBe(true);
    expect(engine.phase).toBe("normal");
    expect(engine.lastRushSession).toMatchObject({ jackpotCount: 0, payoutBalls: 0 });
  });

  it("draws a RUSH jackpot once and resets ST after the presentation", () => {
    const { engine, result } = createEngineWithRushOutcome("jackpot", rushPayoutSpec);

    expect(result.outcome).toBe("jackpot");
    expect(result.payoutBalls).toBe(6000);
    // normal draw + RUSH entry decision + RUSH draw + payout draw
    expect(engine.drawCount).toBe(4);
    expect(engine.phase).toBe("jackpot");
    expect(engine.pendingJackpot?.origin).toBe("rush");

    const resolution = engine.finishJackpot();
    expect(resolution).toMatchObject({
      origin: "rush",
      payoutBalls: 6000,
      stSpinsRemaining: 3,
    });
    expect(engine.phase).toBe("rush");
    expect(engine.rushState).toMatchObject({
      spinsRemaining: 3,
      jackpotCount: 1,
      sessionPayoutBalls: 6000,
    });
  });

  it("keeps accepting RUSH holds during the RUSH jackpot presentation", () => {
    const { engine } = createEngineWithRushOutcome("jackpot", rushPayoutSpec);
    expect(engine.phase).toBe("jackpot");

    const entry = engine.handleRushEntry({ ballId: "during-jackpot" });
    expect(entry).toMatchObject({ accepted: true });
    expect(engine.holdCount).toBe(1);

    const resolution = engine.finishJackpot();
    expect(resolution).not.toBeNull();
    expect(engine.phase).toBe("rush");
    expect(engine.activeHoldCount).toBe(1);
    expect(engine.consumeRushHold()).not.toBeNull();
  });

  it("ignores duplicate right-side ball IDs without consuming a spin", () => {
    const { engine, result } = createEngineWithRushOutcome("miss");
    const drawCount = engine.drawCount;
    const spins = engine.rushState?.spinsRemaining;

    expect(engine.handleRushEntry({ ballId: "right-1" })).toMatchObject({
      accepted: false,
      duplicate: true,
    });
    expect(engine.drawCount).toBe(drawCount);
    expect(engine.rushState?.spinsRemaining).toBe(spins);
    expect(result.outcome).toBe("miss");
  });

  it("adds a RUSH hold on a counter entry and consumes ST only when spun", () => {
    const { engine } = createEngineWithRushOutcome("miss");
    const spins = engine.rushState?.spinsRemaining ?? 0;

    const entry = engine.handleRushEntry({ ballId: "right-2" });
    expect(entry).toMatchObject({ accepted: true, full: false });
    expect(engine.activeHoldCount).toBe(1);
    expect(engine.holdCount).toBe(1);
    expect(engine.rushState?.spinsRemaining).toBe(spins);

    const spun = engine.consumeRushHold();
    expect(spun?.outcome).toBe("miss");
    expect(engine.rushState?.spinsRemaining).toBe(spins - 1);
    expect(engine.holdCount).toBe(0);
  });

  it("caps RUSH holds at four and rejects further entries without a draw", () => {
    const { engine } = createEngineWithRushOutcome("miss");
    for (let index = 0; index < 4; index += 1) {
      expect(engine.handleRushEntry({ ballId: `rush-hold-${index}` })).toMatchObject({
        accepted: true,
      });
    }
    const drawCount = engine.drawCount;

    const full = engine.handleRushEntry({ ballId: "rush-hold-overflow" });

    expect(full).toMatchObject({ accepted: false, full: true, holdCount: 4 });
    expect(engine.drawCount).toBe(drawCount);
    expect(engine.activeHoldCount).toBe(4);
  });

  it("returns no RUSH spin after RUSH has ended", () => {
    const spec = specWith({
      normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
      rush: { jackpotNumerator: 1, jackpotDenominator: 2 },
      entryRate: { numerator: 1, denominator: 1 },
      spins: 1,
    });
    const { engine, result } = createEngineWithRushOutcome("miss", spec);

    expect(result.rushEnded).toBe(true);
    expect(engine.phase).toBe("normal");
    expect(engine.holdCount).toBe(0);
    expect(engine.consumeRushHold()).toBeNull();
  });

  it("ignores right-side entries outside the RUSH phase", () => {
    const engine = new GameEngine({ spec: rushEnabledSpec, seed: "not-rush", now: () => NOW });

    expect(engine.handleRushEntry({ ballId: "right-1" })).toBeNull();
    expect(engine.drawCount).toBe(0);
  });

  it("starts from a debug first jackpot and enters RUSH immediately", () => {
    const engine = new GameEngine({ spec: rushEnabledSpec, seed: "debug-rush", now: () => NOW });

    const resolution = engine.debugStartRush();

    expect(resolution).toMatchObject({
      origin: "normal",
      payoutBalls: originalSpec.states.st.chancePayouts.success,
      rushEntered: true,
      stSpinsRemaining: 3,
    });
    expect(engine.phase).toBe("rush");
    expect(engine.jackpotCount).toBe(1);
    expect(engine.totalPayoutBalls).toBe(originalSpec.states.st.chancePayouts.success);
    expect(engine.drawCount).toBe(0);
    expect(engine.rushState).toMatchObject({ spinsRemaining: 3, entryCount: 1 });
    expect(engine.debugStartRush()).toBeNull();
  });

  it("only starts the debug RUSH from normal with RUSH enabled", () => {
    const disabled = specWith({ entryRate: null });
    const disabledEngine = new GameEngine({ spec: disabled, seed: "debug-disabled" });

    expect(disabledEngine.debugStartRush()).toBeNull();
    expect(disabledEngine.phase).toBe("normal");
    expect(disabledEngine.jackpotCount).toBe(0);

    const { engine } = createEngineWithRushOutcome("miss");
    expect(engine.phase).toBe("rush");
    expect(engine.debugStartRush()).toBeNull();
  });

  it("restores the RUSH phase, ST counter and processed entries from a snapshot", () => {
    const spec = specWith({
      normal: { jackpotNumerator: 1, jackpotDenominator: 2 },
      rush: { jackpotNumerator: 1, jackpotDenominator: 2 },
      entryRate: { numerator: 1, denominator: 1 },
      spins: 3,
    });
    const { engine } = createEngineWithRushOutcome("miss");
    const snapshot = engine.snapshot();

    const restored = GameEngine.fromSnapshot(snapshot, { spec });
    expect(restored.phase).toBe("rush");
    expect(restored.rushState?.spinsRemaining).toBe(engine.rushState?.spinsRemaining);
    expect(restored.handleRushEntry({ ballId: "right-1" })).toMatchObject({
      duplicate: true,
    });
  });

  it("restores pending RUSH holds from a snapshot", () => {
    const { engine } = createEngineWithRushOutcome("miss");
    engine.handleRushEntry({ ballId: "right-pending" });
    expect(engine.holdCount).toBe(1);

    const restored = GameEngine.fromSnapshot(engine.snapshot(), { spec: rushEnabledSpec });

    expect(restored.phase).toBe("rush");
    expect(restored.holdCount).toBe(1);
    expect(restored.consumeRushHold()).not.toBeNull();
  });

  it("rejects snapshots from another machine", () => {
    const engine = new GameEngine({ spec: originalSpec, seed: "spec" });
    const snapshot = engine.snapshot();

    expect(() => GameEngine.fromSnapshot(snapshot, { spec: halfNormalSpec })).not.toThrow();
    expect(() =>
      GameEngine.fromSnapshot(snapshot, {
        spec: parseMachineSpec({ ...originalSpec, id: "another-machine" }),
      }),
    ).toThrow(/different machine/);
  });
});