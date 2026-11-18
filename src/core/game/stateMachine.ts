import type { GameEventBus } from "../events";
import type { MachineSpec } from "../specs/schema";
import type {
  GamePhase,
  JackpotResolution,
  PendingJackpot,
  RushSessionResult,
  RushState,
} from "../types";

export interface GameStateMachineSnapshot {
  readonly version: 2;
  readonly phase: GamePhase;
  readonly jackpotCount: number;
  readonly rushSpinsRemaining: number;
  readonly totalPayoutBalls: number;
  readonly pendingJackpot: PendingJackpot | null;
  readonly currentStreak: number;
  readonly maxStreak: number;
  readonly rushJackpotCount: number;
  readonly rushEntryCount: number;
  readonly rushEndCount: number;
  readonly rushSessionPayoutBalls: number;
  readonly rushSessionStartedAt: number;
  readonly lastResolution: JackpotResolution | null;
  readonly lastRushSession: RushSessionResult | null;
}

export interface GameStateMachineOptions {
  readonly events?: GameEventBus;
  readonly now?: () => number;
  readonly snapshot?: GameStateMachineSnapshot;
}

const PHASES: readonly GamePhase[] = ["normal", "jackpot", "rush", "lush"];

const ALLOWED_TRANSITIONS: Readonly<Record<GamePhase, readonly GamePhase[]>> = {
  normal: ["jackpot", "rush", "lush"],
  jackpot: ["rush", "normal", "lush"],
  rush: ["jackpot", "normal"],
  lush: ["jackpot", "normal"],
};

/**
 * Explicit phase machine for 通常 / 大当たり / RUSH / LUSH.
 *
 * RUSH jackpot payouts and the RUSH entry decision are drawn by the caller and
 * stored as a PendingJackpot. finishJackpot() only applies that stored result,
 * which keeps the RNG order independent of the presentation timing.
 */
export class GameStateMachine {
  private readonly spec: MachineSpec;
  private readonly events?: GameEventBus;
  private readonly now: () => number;
  private phase: GamePhase = "normal";
  private jackpotCount = 0;
  private rushSpinsRemaining = 0;
  private totalPayoutBalls = 0;
  private pendingJackpot: PendingJackpot | null = null;
  private currentStreak = 0;
  private maxStreak = 0;
  private rushJackpotCount = 0;
  private rushEntryCount = 0;
  private rushEndCount = 0;
  private rushSessionPayoutBalls = 0;
  private rushSessionStartedAt = 0;
  private lastResolution: JackpotResolution | null = null;
  private lastRushSession: RushSessionResult | null = null;

  constructor(spec: MachineSpec, options: GameStateMachineOptions = {}) {
    this.spec = spec;
    this.events = options.events;
    this.now = options.now ?? (() => Date.now());
    if (options.snapshot) {
      this.restore(options.snapshot);
    }
  }

  get state(): GameStateMachineSnapshot {
    return {
      version: 2,
      phase: this.phase,
      jackpotCount: this.jackpotCount,
      rushSpinsRemaining: this.rushSpinsRemaining,
      totalPayoutBalls: this.totalPayoutBalls,
      pendingJackpot: this.pendingJackpot ? { ...this.pendingJackpot } : null,
      currentStreak: this.currentStreak,
      maxStreak: this.maxStreak,
      rushJackpotCount: this.rushJackpotCount,
      rushEntryCount: this.rushEntryCount,
      rushEndCount: this.rushEndCount,
      rushSessionPayoutBalls: this.rushSessionPayoutBalls,
      rushSessionStartedAt: this.rushSessionStartedAt,
      lastResolution: this.lastResolution ? { ...this.lastResolution } : null,
      lastRushSession: this.lastRushSession ? { ...this.lastRushSession } : null,
    };
  }

  get currentPhase(): GamePhase {
    return this.phase;
  }

  get totalPayout(): number {
    return this.totalPayoutBalls;
  }

  get pending(): PendingJackpot | null {
    return this.pendingJackpot ? { ...this.pendingJackpot } : null;
  }

  get lastJackpotResolution(): JackpotResolution | null {
    return this.lastResolution ? { ...this.lastResolution } : null;
  }

  get lastRushResult(): RushSessionResult | null {
    return this.lastRushSession ? { ...this.lastRushSession } : null;
  }

  get rushState(): RushState | null {
    if (this.phase !== "rush") return null;
    return {
      spinsRemaining: this.rushSpinsRemaining,
      jackpotCount: this.rushJackpotCount,
      entryCount: this.rushEntryCount,
      endCount: this.rushEndCount,
      currentStreak: this.currentStreak,
      maxStreak: this.maxStreak,
      sessionPayoutBalls: this.rushSessionPayoutBalls,
    };
  }

  canTransitionTo(next: GamePhase): boolean {
    return ALLOWED_TRANSITIONS[this.phase].includes(next);
  }

  /** Store the drawn jackpot result and enter the jackpot presentation phase. */
  beginJackpot(pending: PendingJackpot): void {
    if (this.pendingJackpot) {
      throw new Error("a jackpot is already pending");
    }
    if (pending.sequence !== this.jackpotCount + 1) {
      throw new RangeError("pending jackpot sequence must be the next jackpot");
    }
    if (!Number.isInteger(pending.payoutBalls) || pending.payoutBalls < 0) {
      throw new RangeError("payout must be a non-negative integer");
    }
    this.transitionTo("jackpot");
    this.pendingJackpot = { ...pending };
  }

  /**
   * Commit the pending jackpot. Returns null when there is nothing to finish,
   * which makes the method safe to call again after a reload.
   */
  finishJackpot(): JackpotResolution | null {
    const pending = this.pendingJackpot;
    if (this.phase !== "jackpot" || !pending) return null;

    this.pendingJackpot = null;
    this.jackpotCount = pending.sequence;
    this.recordPayout(pending.payoutBalls);

    if (pending.origin === "normal") {
      this.currentStreak = 1;
      this.maxStreak = Math.max(this.maxStreak, this.currentStreak);
      if (pending.rushEntered === true) {
        this.enterRush(this.spec.states.st.spins);
      } else {
        this.transitionTo("normal");
        this.rushSpinsRemaining = 0;
      }
    } else if (pending.origin === "rush") {
      this.rushJackpotCount += 1;
      this.rushSessionPayoutBalls += pending.payoutBalls;
      this.currentStreak += 1;
      this.maxStreak = Math.max(this.maxStreak, this.currentStreak);
      this.transitionTo("rush");
      this.rushSpinsRemaining = this.spec.states.st.spins;
    } else {
      this.currentStreak += 1;
      this.maxStreak = Math.max(this.maxStreak, this.currentStreak);
      this.rushSpinsRemaining = 0;
      this.transitionTo("lush");
    }

    const resolution: JackpotResolution = {
      ...pending,
      stSpinsRemaining: this.rushSpinsRemaining,
      currentStreak: this.currentStreak,
    };
    this.lastResolution = resolution;
    return { ...resolution };
  }

  enterRush(spins = this.spec.states.st.spins): void {
    if (!this.spec.states.st.enabled) {
      throw new Error("RUSH is not enabled for this machine");
    }
    if (!Number.isInteger(spins) || spins <= 0) {
      throw new RangeError("RUSH spin count must be a positive integer");
    }
    this.transitionTo("rush");
    this.rushSpinsRemaining = spins;
    this.rushJackpotCount = 0;
    this.rushSessionPayoutBalls = 0;
    this.rushSessionStartedAt = this.now();
    this.rushEntryCount += 1;
  }

  /** Consume one RUSH spin after a miss. Ends RUSH exactly when it reaches 0. */
  resolveRushMiss(): {
    readonly spinsRemaining: number;
    readonly rushEnded: boolean;
    readonly session: RushSessionResult | null;
  } {
    if (this.phase !== "rush") {
      throw new Error(`cannot consume a RUSH spin from phase ${this.phase}`);
    }
    if (this.rushSpinsRemaining <= 0) {
      throw new Error("cannot consume a RUSH spin when none remain");
    }

    this.rushSpinsRemaining -= 1;
    if (this.rushSpinsRemaining > 0) {
      return { spinsRemaining: this.rushSpinsRemaining, rushEnded: false, session: null };
    }
    return { spinsRemaining: 0, rushEnded: true, session: this.endRush() };
  }

  /** Close the current RUSH session and return its summary. */
  endRush(): RushSessionResult {
    if (this.phase !== "rush") {
      throw new Error(`cannot end RUSH from phase ${this.phase}`);
    }
    const session: RushSessionResult = {
      sequence: this.rushEntryCount,
      startedAt: this.rushSessionStartedAt,
      endedAt: this.now(),
      jackpotCount: this.rushJackpotCount,
      payoutBalls: this.rushSessionPayoutBalls,
      finalStreak: this.currentStreak,
    };
    this.rushEndCount += 1;
    this.lastRushSession = session;
    this.transitionTo("normal");
    this.rushSpinsRemaining = 0;
    this.rushJackpotCount = 0;
    this.rushSessionPayoutBalls = 0;
    this.rushSessionStartedAt = 0;
    return { ...session };
  }

  enterLUSH(): void {
    if (!this.spec.states.lush.enabled) {
      throw new Error("LUSH is not enabled for this machine");
    }
    this.transitionTo("lush");
  }

  returnToNormal(): void {
    this.transitionTo("normal");
    this.rushSpinsRemaining = 0;
    this.pendingJackpot = null;
  }

  recordPayout(balls: number): void {
    if (!Number.isInteger(balls) || balls < 0) {
      throw new RangeError("payout must be a non-negative integer");
    }
    this.totalPayoutBalls += balls;
  }

  reset(): void {
    this.phase = "normal";
    this.jackpotCount = 0;
    this.rushSpinsRemaining = 0;
    this.totalPayoutBalls = 0;
    this.pendingJackpot = null;
    this.currentStreak = 0;
    this.maxStreak = 0;
    this.rushJackpotCount = 0;
    this.rushEntryCount = 0;
    this.rushEndCount = 0;
    this.rushSessionPayoutBalls = 0;
    this.rushSessionStartedAt = 0;
    this.lastResolution = null;
    this.lastRushSession = null;
  }

  snapshot(): GameStateMachineSnapshot {
    return this.state;
  }

  private transitionTo(next: GamePhase): void {
    if (!PHASES.includes(next)) {
      throw new RangeError(`unknown game phase: ${String(next)}`);
    }
    if (!this.canTransitionTo(next)) {
      throw new Error(`illegal phase transition: ${this.phase} -> ${next}`);
    }
    const from = this.phase;
    this.phase = next;
    this.events?.emit("game:phase", { from, to: next });
  }

  private restore(snapshot: GameStateMachineSnapshot): void {
    if (snapshot.version !== 2) {
      throw new RangeError(`unsupported state machine snapshot version: ${String(snapshot.version)}`);
    }
    if (!PHASES.includes(snapshot.phase)) {
      throw new RangeError(`unknown game phase in snapshot: ${String(snapshot.phase)}`);
    }
    assertNonNegativeIntegers(snapshot, [
      "jackpotCount",
      "rushSpinsRemaining",
      "totalPayoutBalls",
      "currentStreak",
      "maxStreak",
      "rushJackpotCount",
      "rushEntryCount",
      "rushEndCount",
      "rushSessionPayoutBalls",
    ]);
    if (!Number.isFinite(snapshot.rushSessionStartedAt) || snapshot.rushSessionStartedAt < 0) {
      throw new RangeError("game state snapshot contains an invalid RUSH start time");
    }

    this.phase = snapshot.phase;
    this.jackpotCount = snapshot.jackpotCount;
    this.rushSpinsRemaining = snapshot.rushSpinsRemaining;
    this.totalPayoutBalls = snapshot.totalPayoutBalls;
    this.currentStreak = snapshot.currentStreak;
    this.maxStreak = snapshot.maxStreak;
    this.rushJackpotCount = snapshot.rushJackpotCount;
    this.rushEntryCount = snapshot.rushEntryCount;
    this.rushEndCount = snapshot.rushEndCount;
    this.rushSessionPayoutBalls = snapshot.rushSessionPayoutBalls;
    this.rushSessionStartedAt = snapshot.rushSessionStartedAt;
    this.pendingJackpot = snapshot.pendingJackpot ? restorePending(snapshot.pendingJackpot) : null;
    this.lastResolution = snapshot.lastResolution ? restoreResolution(snapshot.lastResolution) : null;
    this.lastRushSession = snapshot.lastRushSession
      ? restoreRushSession(snapshot.lastRushSession)
      : null;
  }
}

function assertNonNegativeIntegers(value: object, keys: readonly string[]): void {
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const entry = record[key];
    if (!Number.isInteger(entry) || (entry as number) < 0) {
      throw new RangeError(`game state snapshot contains an invalid counter: ${key}`);
    }
  }
}

function restorePending(value: PendingJackpot): PendingJackpot {
  if (value.origin !== "normal" && value.origin !== "rush" && value.origin !== "lush") {
    throw new RangeError("pending jackpot contains an unknown origin");
  }
  if (!Number.isInteger(value.payoutBalls) || value.payoutBalls < 0) {
    throw new RangeError("pending jackpot contains an invalid payout");
  }
  if (value.payoutIndex !== null && (!Number.isInteger(value.payoutIndex) || value.payoutIndex < 0)) {
    throw new RangeError("pending jackpot contains an invalid payout index");
  }
  if (value.rushEntered !== null && typeof value.rushEntered !== "boolean") {
    throw new RangeError("pending jackpot contains an invalid RUSH entry result");
  }
  if (!Number.isInteger(value.sequence) || value.sequence < 1) {
    throw new RangeError("pending jackpot contains an invalid sequence");
  }
  if (!Number.isFinite(value.at) || value.at < 0) {
    throw new RangeError("pending jackpot contains an invalid timestamp");
  }
  if (!Number.isInteger(value.stSpinsBefore) || value.stSpinsBefore < 0) {
    throw new RangeError("pending jackpot contains an invalid ST count");
  }
  return { ...value };
}

function restoreResolution(value: JackpotResolution): JackpotResolution {
  const pending = restorePending(value);
  if (!Number.isInteger(value.stSpinsRemaining) || value.stSpinsRemaining < 0) {
    throw new RangeError("jackpot resolution contains an invalid ST count");
  }
  if (!Number.isInteger(value.currentStreak) || value.currentStreak < 0) {
    throw new RangeError("jackpot resolution contains an invalid streak");
  }
  return { ...pending, stSpinsRemaining: value.stSpinsRemaining, currentStreak: value.currentStreak };
}

function restoreRushSession(value: RushSessionResult): RushSessionResult {
  for (const key of ["sequence", "jackpotCount", "payoutBalls", "finalStreak"] as const) {
    if (!Number.isInteger(value[key]) || value[key] < 0) {
      throw new RangeError(`RUSH session snapshot contains an invalid ${key}`);
    }
  }
  if (!Number.isFinite(value.startedAt) || value.startedAt < 0) {
    throw new RangeError("RUSH session snapshot contains an invalid start time");
  }
  if (!Number.isFinite(value.endedAt) || value.endedAt < 0) {
    throw new RangeError("RUSH session snapshot contains an invalid end time");
  }
  return { ...value };
}