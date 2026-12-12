/**
 * Domain types for the pachinko game core.
 *
 * This module is intentionally free of DOM, Vue, Rails and physics-engine
 * dependencies so that the rules can be tested and simulated in isolation.
 */

/** High-level game phase. */
export type GamePhase = "normal" | "jackpot" | "rush" | "lush";

/** Result of a single lottery draw. */
export type LotteryOutcome = "jackpot" | "miss";

/** Which lottery produced a stored draw. */
export type LotteryDrawKind = "normal" | "rush";

/** Where a ball entered the game. */
export type EntrySource = "normal" | "right" | "electric" | "attacker" | "general";
export type HoldColor = "normal" | "blue" | "green" | "red" | "gold" | "rainbow";

/** Whether a jackpot was triggered from the normal state or during RUSH. */
export type JackpotOrigin = "normal" | "rush" | "lush";

/** A lottery result that is created exactly once, at entry time. */
export interface LotteryDraw {
  readonly kind: LotteryDrawKind;
  readonly outcome: LotteryOutcome;
  readonly numerator: number;
  readonly denominator: number;
  /** Monotonic draw counter, useful for replay/audit logs. */
  readonly drawSequence: number;
}

/** Independent RUSH entry lottery, made once when a normal jackpot is fixed. */
export interface RushEntryDraw {
  readonly entered: boolean;
  readonly numerator: number;
  readonly denominator: number;
  readonly drawSequence: number;
}

/** Independent RUSH payout lottery. */
export interface RushPayoutDraw {
  readonly payoutBalls: number;
  readonly weightIndex: number;
  readonly drawSequence: number;
}

/** A jackpot result that has been drawn but not yet revealed by the UI. */
export interface PendingJackpot {
  readonly origin: JackpotOrigin;
  readonly payoutBalls: number;
  readonly payoutIndex: number | null;
  /**
   * RUSH CHANCE result for a normal jackpot: true = success bonus follows and
   * enters RUSH, false = challenge fails and returns to normal. null in RUSH.
   */
  readonly rushEntered: boolean | null;
  readonly sequence: number;
  readonly at: number;
  readonly stSpinsBefore: number;
}

/** The committed result returned when the jackpot presentation finishes. */
export interface JackpotResolution extends PendingJackpot {
  readonly stSpinsRemaining: number;
  readonly currentStreak: number;
}

/** Result of one completed RUSH session. */
export interface RushSessionResult {
  readonly sequence: number;
  readonly startedAt: number;
  readonly endedAt: number;
  readonly jackpotCount: number;
  readonly payoutBalls: number;
  readonly finalStreak: number;
}

/** Result of a right-side counter entry during RUSH. */
export interface RushHoldEntryResult {
  readonly accepted: boolean;
  readonly duplicate: boolean;
  readonly full: boolean;
  readonly holdCount: number;
  readonly hold?: HoldEntry;
  readonly draw?: LotteryDraw;
}

/** Result of a single right-side RUSH spin. */
export interface RushSpinResult {
  readonly ballId: string;
  readonly holdColor?: HoldColor;
  readonly outcome: LotteryOutcome;
  readonly payoutBalls: number;
  readonly payoutIndex: number | null;
  readonly spinsRemaining: number;
  readonly rushJackpotCount: number;
  readonly currentStreak: number;
  readonly rushEnded: boolean;
  readonly jackpotSequence: number | null;
  readonly at: number;
}

/** Serializable RUSH state. */
export interface RushState {
  readonly spinsRemaining: number;
  readonly jackpotCount: number;
  readonly entryCount: number;
  readonly endCount: number;
  readonly currentStreak: number;
  readonly maxStreak: number;
  readonly sessionPayoutBalls: number;
}

/** A retained ball (hold) and the lottery result that belongs to it. */
export interface HoldEntry {
  readonly id: string;
  readonly ballId: string;
  readonly source: EntrySource;
  readonly draw: LotteryDraw;
  readonly createdAt: number;
  /** Visual cue rolled independently from the jackpot lottery. */
  readonly color?: HoldColor;
}

/** Raw entry notification from the physics layer. */
export interface EntryEvent {
  readonly ballId: string;
  readonly source?: EntrySource;
  readonly enteredAt?: number;
}

/** Jackpot metadata for the current machine specification. */
export interface JackpotInfo {
  readonly roundCount: number;
  readonly payoutBalls: number;
  readonly isST: boolean;
  readonly isLUSH: boolean;
}

/** Derived payout/investment information. */
export interface PayoutInfo {
  readonly totalBalls: number;
  readonly investedYen: number;
  readonly payoutBalls: number;
  readonly differenceBalls: number;
}

/** Serializable RNG state so a game can be resumed exactly. */
export interface RandomSnapshot {
  readonly seed: string;
  readonly state: readonly [number, number, number, number];
  readonly draws: number;
}

/** Result of trying to put a ball into the hold queue. */
export type HoldAddResult =
  | { readonly accepted: true; readonly entry: HoldEntry; readonly holdCount: number }
  | {
      readonly accepted: false;
      readonly reason: "duplicate" | "full";
      readonly holdCount: number;
    };

/** Result of consuming the oldest hold. */
export interface HoldConsumeResult {
  readonly consumed: boolean;
  readonly hold?: HoldEntry;
  readonly holdCount: number;
  /** Present when a hold exists but the current phase does not allow consuming it. */
  readonly reason?: "phase";
}

/** Result returned by GameEngine.handleEntry. */
export type EntryOutcome =
  | {
      readonly accepted: true;
      readonly duplicate: false;
      readonly full: false;
      readonly phase: false;
      readonly entry: HoldEntry;
      readonly draw: LotteryDraw;
      readonly holdCount: number;
    }
  | {
      readonly accepted: false;
      readonly duplicate: true;
      readonly full: false;
      readonly phase: false;
      readonly holdCount: number;
    }
  | {
      readonly accepted: false;
      readonly duplicate: false;
      readonly full: true;
      readonly phase: false;
      readonly holdCount: number;
    }
  | {
      readonly accepted: false;
      readonly duplicate: false;
      readonly full: false;
      readonly phase: true;
      readonly holdCount: number;
    };
