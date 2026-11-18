import { describe, expect, it } from "vitest";

import { GameStateMachine } from "../../src/core/game/stateMachine";
import { getOriginalMachineSpec, parseMachineSpec } from "../../src/core/specs/schema";
import type { PendingJackpot } from "../../src/core/types";

const originalSpec = getOriginalMachineSpec();

const rushSpec = parseMachineSpec({
  ...originalSpec,
  states: {
    st: {
      enabled: true,
      spins: 3,
      entryRate: { numerator: 1, denominator: 2 },
      chancePayouts: originalSpec.states.st.chancePayouts,
      payouts: originalSpec.states.st.payouts,
    },
    lush: { enabled: true, spins: 0 },
  },
});

function pending(sequence: number, overrides: Partial<PendingJackpot> = {}): PendingJackpot {
  return {
    origin: "normal",
    payoutBalls: originalSpec.payout.jackpotBalls,
    payoutIndex: null,
    rushEntered: false,
    sequence,
    at: 1_000,
    stSpinsBefore: 0,
    ...overrides,
  };
}

describe("GameStateMachine", () => {
  it("starts in the normal phase", () => {
    const machine = new GameStateMachine(originalSpec);
    expect(machine.currentPhase).toBe("normal");
    expect(machine.state.jackpotCount).toBe(0);
    expect(machine.rushState).toBeNull();
  });

  it("stores a drawn jackpot and commits it exactly once", () => {
    const machine = new GameStateMachine(originalSpec);

    machine.beginJackpot(pending(1));
    expect(machine.currentPhase).toBe("jackpot");
    expect(machine.pending?.sequence).toBe(1);

    const resolution = machine.finishJackpot();

    expect(resolution).toMatchObject({
      origin: "normal",
      payoutBalls: originalSpec.payout.jackpotBalls,
      rushEntered: false,
      stSpinsRemaining: 0,
      currentStreak: 1,
    });
    expect(machine.currentPhase).toBe("normal");
    expect(machine.state.jackpotCount).toBe(1);
    expect(machine.totalPayout).toBe(originalSpec.payout.jackpotBalls);
    expect(machine.finishJackpot()).toBeNull();
  });

  it("enters RUSH when the stored normal jackpot decided so", () => {
    const machine = new GameStateMachine(rushSpec);

    machine.beginJackpot(pending(1, { rushEntered: true }));
    const resolution = machine.finishJackpot();

    expect(resolution?.rushEntered).toBe(true);
    expect(machine.currentPhase).toBe("rush");
    expect(machine.rushState).toMatchObject({
      spinsRemaining: 3,
      jackpotCount: 0,
      entryCount: 1,
      endCount: 0,
      currentStreak: 1,
    });
  });

  it("consumes RUSH spins and ends exactly when they reach zero", () => {
    const machine = new GameStateMachine(rushSpec);
    machine.enterRush(2);

    const first = machine.resolveRushMiss();
    expect(first).toEqual({ spinsRemaining: 1, rushEnded: false, session: null });
    expect(machine.currentPhase).toBe("rush");

    const last = machine.resolveRushMiss();
    expect(last.rushEnded).toBe(true);
    expect(last.spinsRemaining).toBe(0);
    expect(last.session).toMatchObject({
      sequence: 1,
      jackpotCount: 0,
      payoutBalls: 0,
      finalStreak: 0,
    });
    expect(machine.currentPhase).toBe("normal");
    expect(machine.state.rushEndCount).toBe(1);
    expect(machine.lastRushResult).toEqual(last.session);
  });

  it("resets the ST counter when a RUSH jackpot is committed", () => {
    const machine = new GameStateMachine(rushSpec);
    machine.enterRush(3);
    machine.resolveRushMiss();

    machine.beginJackpot(
      pending(1, {
        origin: "rush",
        payoutBalls: 6000,
        payoutIndex: 1,
        rushEntered: null,
      }),
    );
    const resolution = machine.finishJackpot();

    expect(resolution).toMatchObject({
      origin: "rush",
      payoutBalls: 6000,
      rushEntered: null,
      stSpinsRemaining: 3,
      currentStreak: 1,
    });
    expect(machine.currentPhase).toBe("rush");
    expect(machine.rushState).toMatchObject({
      spinsRemaining: 3,
      jackpotCount: 1,
      sessionPayoutBalls: 6000,
      currentStreak: 1,
    });
    expect(machine.totalPayout).toBe(6000);
  });

  it("resets ST to the full count even when the RUSH payout is zero", () => {
    const machine = new GameStateMachine(rushSpec);
    machine.enterRush(2);
    expect(machine.resolveRushMiss().spinsRemaining).toBe(1);

    machine.beginJackpot(
      pending(1, {
        origin: "rush",
        payoutBalls: 0,
        payoutIndex: 2,
        rushEntered: null,
      }),
    );
    const resolution = machine.finishJackpot();

    expect(resolution).toMatchObject({
      origin: "rush",
      payoutBalls: 0,
      stSpinsRemaining: 3,
    });
    expect(machine.currentPhase).toBe("rush");
    expect(machine.rushState?.spinsRemaining).toBe(3);
    expect(machine.totalPayout).toBe(0);
  });

  it("does not double-decrement ST on a RUSH jackpot", () => {
    const machine = new GameStateMachine(rushSpec);
    machine.enterRush(2);

    machine.beginJackpot(
      pending(1, { origin: "rush", payoutBalls: 1500, payoutIndex: 0, rushEntered: null }),
    );
    machine.finishJackpot();

    expect(machine.rushState?.spinsRemaining).toBe(3);
    expect(machine.finishJackpot()).toBeNull();
    expect(machine.rushState?.spinsRemaining).toBe(3);
  });

  it("supports LUSH when the machine enables it", () => {
    const machine = new GameStateMachine(rushSpec);

    machine.enterLUSH();

    expect(machine.currentPhase).toBe("lush");
    machine.returnToNormal();
    expect(machine.currentPhase).toBe("normal");
  });

  it("refuses disabled RUSH/LUSH transitions", () => {
    const disabledSpec = parseMachineSpec({
      ...originalSpec,
      states: {
        st: { ...originalSpec.states.st, enabled: false, entryRate: null },
        lush: { ...originalSpec.states.lush, enabled: false },
      },
    });
    const machine = new GameStateMachine(disabledSpec);

    expect(() => machine.enterRush()).toThrow(/RUSH is not enabled/);
    expect(() => machine.enterLUSH()).toThrow(/LUSH is not enabled/);
  });

  it("refuses a RUSH spin outside the RUSH phase", () => {
    const machine = new GameStateMachine(rushSpec);
    expect(() => machine.resolveRushMiss()).toThrow(/phase normal/);
  });

  it("refuses a jackpot sequence that skips ahead", () => {
    const machine = new GameStateMachine(originalSpec);
    expect(() => machine.beginJackpot(pending(2))).toThrow(/next jackpot/);
  });

  it("tracks payouts as integers", () => {
    const machine = new GameStateMachine(originalSpec);

    machine.recordPayout(1500);
    machine.recordPayout(250);

    expect(machine.totalPayout).toBe(1750);
    expect(() => machine.recordPayout(-1)).toThrow(RangeError);
  });

  it("restores from a snapshot", () => {
    const machine = new GameStateMachine(rushSpec);
    machine.beginJackpot(pending(1, { rushEntered: true }));
    const snapshot = machine.snapshot();

    const restored = new GameStateMachine(rushSpec, { snapshot });

    expect(restored.currentPhase).toBe("jackpot");
    expect(restored.state).toEqual(snapshot);
    expect(restored.pending?.rushEntered).toBe(true);
  });

  it("rejects invalid snapshots", () => {
    const machine = new GameStateMachine(originalSpec);
    const snapshot = { ...machine.snapshot(), phase: "unknown" as never };

    expect(() => new GameStateMachine(originalSpec, { snapshot })).toThrow(RangeError);
  });
});