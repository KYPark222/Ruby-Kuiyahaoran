import { describe, expect, it } from "vitest";

import {
  getOriginalMachineSpec,
  MachineSpecError,
  parseMachineSpec,
} from "../../src/core/specs/schema";

function enabledRushSpec() {
  const spec = getOriginalMachineSpec();
  return {
    ...spec,
    states: {
      ...spec.states,
      st: {
        ...spec.states.st,
        enabled: true,
        entryRate: { numerator: 1, denominator: 4 },
      },
    },
  };
}

describe("machine specification schema", () => {
  it("loads the original machine specification", () => {
    const spec = getOriginalMachineSpec();

    expect(spec.schemaVersion).toBe(2);
    expect(spec.id).toBe("original-machine");
    expect(spec.name).toBe("ORBIT-01");
    expect(spec.holdLimit).toBe(4);
    expect(spec.lottery.normal.jackpotNumerator / spec.lottery.normal.jackpotDenominator).toBe(
      1 / 399,
    );
    expect(spec.lottery.rush.jackpotNumerator / spec.lottery.rush.jackpotDenominator).toBe(
      1 / 99,
    );
    expect(spec.states.st.spins).toBe(159);
    expect(spec.payout.jackpotBalls).toBeGreaterThan(0);
  });

  it("enables RUSH with the configured 10% entry rate", () => {
    const spec = getOriginalMachineSpec();

    expect(spec.states.st.enabled).toBe(true);
    expect(spec.states.st.entryRate).toEqual({ numerator: 1, denominator: 10 });
    expect(spec.states.st.chancePayouts).toEqual({ success: 10500, miss: 500 });
    expect(spec.states.st.payouts).toEqual([
      { balls: 1500, weight: 25 },
      { balls: 6000, weight: 50 },
      { balls: 0, weight: 5 },
      { balls: 10500, weight: 20 },
    ]);
    expect(spec.states.st.payouts.reduce((sum, payout) => sum + payout.weight, 0)).toBe(100);
  });

  it("returns a frozen specification", () => {
    const spec = getOriginalMachineSpec();
    expect(Object.isFrozen(spec)).toBe(true);
    expect(Object.isFrozen(spec.lottery.normal)).toBe(true);
    expect(Object.isFrozen(spec.states.st.payouts)).toBe(true);
  });

  it("rejects zero or negative probabilities", () => {
    const spec = getOriginalMachineSpec();
    const invalid = {
      ...spec,
      lottery: { ...spec.lottery, normal: { jackpotNumerator: 1, jackpotDenominator: 0 } },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(MachineSpecError);
  });

  it("rejects a numerator greater than or equal to the denominator", () => {
    const spec = getOriginalMachineSpec();
    const invalid = {
      ...spec,
      lottery: { ...spec.lottery, normal: { jackpotNumerator: 399, jackpotDenominator: 399 } },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(/jackpotNumerator must be smaller/);
  });

  it("rejects an invalid hold limit", () => {
    const spec = getOriginalMachineSpec();

    expect(() => parseMachineSpec({ ...spec, holdLimit: 0 })).toThrow(MachineSpecError);
    expect(() => parseMachineSpec({ ...spec, holdLimit: 9 })).toThrow(MachineSpecError);
  });

  it("rejects payout weights that do not add up to 100", () => {
    const spec = enabledRushSpec();
    const invalid = {
      ...spec,
      states: {
        ...spec.states,
        st: {
          ...spec.states.st,
          payouts: [
            { balls: 1500, weight: 50 },
            { balls: 6000, weight: 40 },
          ],
        },
      },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(/weights must add up to 100/);
  });

  it("requires an entry rate when RUSH is enabled", () => {
    const spec = getOriginalMachineSpec();
    const invalid = {
      ...spec,
      states: {
        ...spec.states,
        st: { ...spec.states.st, enabled: true, entryRate: null },
      },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(/entryRate is required/);
  });

  it("rejects negative RUSH CHANCE payouts", () => {
    const spec = getOriginalMachineSpec();
    const invalid = {
      ...spec,
      states: {
        ...spec.states,
        st: {
          ...spec.states.st,
          chancePayouts: { success: -1, miss: 500 },
        },
      },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(MachineSpecError);
  });

  it("accepts an enabled RUSH specification with a valid rate", () => {
    const parsed = parseMachineSpec(enabledRushSpec());

    expect(parsed.states.st.enabled).toBe(true);
    expect(parsed.states.st.entryRate).toEqual({ numerator: 1, denominator: 4 });
  });

  it("rejects an entry rate above one", () => {
    const spec = enabledRushSpec();
    const invalid = {
      ...spec,
      states: {
        ...spec.states,
        st: { ...spec.states.st, entryRate: { numerator: 5, denominator: 4 } },
      },
    };

    expect(() => parseMachineSpec(invalid)).toThrow(/numerator must be smaller/);
  });

  it("rejects missing and unknown fields", () => {
    const spec = getOriginalMachineSpec();

    expect(() => parseMachineSpec({ ...spec, name: "" })).toThrow(MachineSpecError);
    expect(() => parseMachineSpec({ ...spec, unexpected: true })).toThrow(MachineSpecError);
  });

  it("reports the invalid paths", () => {
    const spec = getOriginalMachineSpec();
    const invalid = { ...spec, holdLimit: 0 };

    try {
      parseMachineSpec(invalid);
      throw new Error("expected parseMachineSpec to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(MachineSpecError);
      const issues = (error as MachineSpecError).issues;
      expect(issues.some((issue) => issue.startsWith("holdLimit:"))).toBe(true);
    }
  });
});