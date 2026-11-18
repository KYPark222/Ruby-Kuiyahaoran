import type { LotteryDraw, RushEntryDraw, RushPayoutDraw } from "../types";
import type { SeededRandom } from "../rng/seededRandom";
import type { MachineSpec, Rate, RushPayoutEntry } from "../specs/schema";

export interface LotteryEngine {
  /** Draw once for a normal (heso) entry. */
  drawNormal(): LotteryDraw;
  /** Draw once for a right-side RUSH entry. */
  drawRush(): LotteryDraw;
  /** Independent RUSH entry lottery, made when a normal jackpot is fixed. */
  drawRushEntry(rate: Rate): RushEntryDraw;
  /** Independent weighted payout lottery for a RUSH jackpot. */
  drawRushPayout(payouts: readonly RushPayoutEntry[]): RushPayoutDraw;
  /** Number of draws performed; persisted so audit sequences continue. */
  readonly drawCount: number;
}

export interface LotteryEngineOptions {
  readonly spec: MachineSpec;
  readonly rng: SeededRandom;
  /** Restored draw count for snapshot/resume. */
  readonly drawSequence?: number;
}

/**
 * Lottery engine. It only draws; it never mutates holds or game state.
 * The caller must store the returned normal/rush draw on the hold at entry
 * time. RUSH entry and payout results are stored on the pending jackpot.
 */
export function createLotteryEngine({
  spec,
  rng,
  drawSequence = 0,
}: LotteryEngineOptions): LotteryEngine {
  if (!Number.isInteger(drawSequence) || drawSequence < 0) {
    throw new RangeError("drawSequence must be a non-negative integer");
  }

  let sequence = drawSequence;
  const normalOdds = spec.lottery.normal;
  const rushOdds = spec.lottery.rush;

  function nextSequence(): number {
    sequence += 1;
    return sequence;
  }

  function draw(kind: "normal" | "rush"): LotteryDraw {
    const odds = kind === "normal" ? normalOdds : rushOdds;
    const outcome = rng.chance(odds.jackpotNumerator, odds.jackpotDenominator)
      ? "jackpot"
      : "miss";
    return {
      kind,
      outcome,
      numerator: odds.jackpotNumerator,
      denominator: odds.jackpotDenominator,
      drawSequence: nextSequence(),
    };
  }

  return {
    drawNormal(): LotteryDraw {
      return draw("normal");
    },
    drawRush(): LotteryDraw {
      return draw("rush");
    },
    drawRushEntry(rate: Rate): RushEntryDraw {
      if (rate === null) {
        throw new Error("RUSH entry rate is not configured");
      }
      const entered = rng.chance(rate.numerator, rate.denominator);
      return {
        entered,
        numerator: rate.numerator,
        denominator: rate.denominator,
        drawSequence: nextSequence(),
      };
    },
    drawRushPayout(payouts: readonly RushPayoutEntry[]): RushPayoutDraw {
      if (payouts.length === 0) {
        throw new RangeError("RUSH payout table must not be empty");
      }
      const totalWeight = payouts.reduce((sum, payout) => sum + payout.weight, 0);
      if (!Number.isInteger(totalWeight) || totalWeight <= 0) {
        throw new RangeError("RUSH payout weights must add up to a positive integer");
      }

      let ticket = rng.intBelow(totalWeight);
      let weightIndex = 0;
      for (; weightIndex < payouts.length; weightIndex += 1) {
        const weight = payouts[weightIndex]?.weight ?? 0;
        if (ticket < weight) break;
        ticket -= weight;
      }
      const payout = payouts[Math.min(weightIndex, payouts.length - 1)];
      if (!payout) {
        throw new Error("RUSH payout selection failed");
      }
      return {
        payoutBalls: payout.balls,
        weightIndex,
        drawSequence: nextSequence(),
      };
    },
    get drawCount(): number {
      return sequence;
    },
  };
}