import { z } from "zod";

import originalMachineJson from "./original-machine.json";

/**
 * Zod schema for machine specifications. Keeping the spec in JSON makes
 * probabilities and payout tables data rather than code.
 */
const oddsSchema = z
  .object({
    jackpotNumerator: z.number().int().min(1),
    jackpotDenominator: z.number().int().min(2),
  })
  .strict()
  .refine((odds) => odds.jackpotNumerator < odds.jackpotDenominator, {
    message: "jackpotNumerator must be smaller than jackpotDenominator",
    path: ["jackpotNumerator"],
  });

const rateSchema = z
  .object({
    numerator: z.number().int().min(0),
    denominator: z.number().int().min(1),
  })
  .strict()
  .refine((rate) => rate.numerator <= rate.denominator, {
    message: "numerator must be smaller than or equal to denominator",
    path: ["numerator"],
  });

const payoutEntrySchema = z
  .object({
    balls: z.number().int().min(0),
    weight: z.number().int().min(0),
  })
  .strict();

/**
 * Payouts for the RUSH CHANCE that always follows a first jackpot. The entry
 * rate itself is shared with `st.entryRate`: the same 1/10 draw decides both
 * RUSH entry and which payout is awarded.
 */
const chancePayoutsSchema = z
  .object({
    success: z.number().int().min(0),
    miss: z.number().int().min(0),
  })
  .strict();

const stateSchema = z
  .object({
    enabled: z.boolean(),
    spins: z.number().int().min(0),
  })
  .strict();

const rushStateSchema = z
  .object({
    enabled: z.boolean(),
    spins: z.number().int().min(0),
    /** RUSH CHANCE probability. null is allowed only while RUSH is disabled. */
    entryRate: rateSchema.nullable(),
    /** Payout awarded by the first-jackpot RUSH CHANCE draw. */
    chancePayouts: chancePayoutsSchema,
    payouts: z.array(payoutEntrySchema).min(1),
  })
  .strict()
  .superRefine((state, context) => {
    const totalWeight = state.payouts.reduce((sum, payout) => sum + payout.weight, 0);
    if (totalWeight !== 100) {
      context.addIssue({
        code: "custom",
        message: "payout weights must add up to 100",
        path: ["payouts"],
      });
    }
    if (!state.payouts.some((payout) => payout.weight > 0)) {
      context.addIssue({
        code: "custom",
        message: "at least one payout weight must be positive",
        path: ["payouts"],
      });
    }
    if (state.enabled) {
      if (state.entryRate === null) {
        context.addIssue({
          code: "custom",
          message: "entryRate is required when RUSH is enabled",
          path: ["entryRate"],
        });
      }
      if (state.spins < 1) {
        context.addIssue({
          code: "custom",
          message: "spins must be positive when RUSH is enabled",
          path: ["spins"],
        });
      }
    }
  });

export const machineSpecSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    holdLimit: z.number().int().min(1).max(8),
    lottery: z
      .object({
        normal: oddsSchema,
        rush: oddsSchema,
      })
      .strict(),
    payout: z
      .object({
        jackpotBalls: z.number().int().min(0),
        roundCount: z.number().int().min(0),
      })
      .strict(),
    states: z
      .object({
        st: rushStateSchema,
        lush: stateSchema,
      })
      .strict(),
  })
  .strict();

export type MachineSpec = z.infer<typeof machineSpecSchema>;
export type JackpotOdds = MachineSpec["lottery"]["normal"];
export type RushPayoutEntry = MachineSpec["states"]["st"]["payouts"][number];
export type RushChancePayouts = MachineSpec["states"]["st"]["chancePayouts"];
export type Rate = MachineSpec["states"]["st"]["entryRate"];

export class MachineSpecError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid machine specification: ${issues.join("; ")}`);
    this.name = "MachineSpecError";
    this.issues = issues;
  }
}

/** Validate unknown input and return a frozen, typed spec. */
export function parseMachineSpec(input: unknown): MachineSpec {
  const result = machineSpecSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    });
    throw new MachineSpecError(issues);
  }
  return deepFreeze(result.data);
}

export function getOriginalMachineSpec(): MachineSpec {
  return parseMachineSpec(originalMachineJson);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}