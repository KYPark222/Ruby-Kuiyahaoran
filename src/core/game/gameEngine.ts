import { GameEventBus, type GameEventListener, type GameEventName } from "../events";
import { HoldQueue, type HoldQueueSnapshot } from "../holds/holdQueue";
import { createLotteryEngine, type LotteryEngine } from "../lottery/lottery";
import { SeededRandom } from "../rng/seededRandom";
import type { MachineSpec } from "../specs/schema";
import type {
  EntryEvent,
  EntryOutcome,
  GamePhase,
  HoldColor,
  HoldEntry,
  LotteryDraw,
  HoldConsumeResult,
  JackpotResolution,
  PendingJackpot,
  RandomSnapshot,
  RushHoldEntryResult,
  RushSessionResult,
  RushSpinResult,
  RushState,
} from "../types";
import { GameStateMachine, type GameStateMachineSnapshot } from "./stateMachine";

export interface GameEngineSnapshot {
  readonly version: 2;
  readonly specId: string;
  readonly specSchemaVersion: number;
  readonly rng: RandomSnapshot;
  readonly holds: HoldQueueSnapshot;
  /** RUSH counter holds. Omitted by snapshots created before RUSH holds existed. */
  readonly rushHolds?: HoldQueueSnapshot;
  readonly lotteryDrawSequence: number;
  readonly machine: GameStateMachineSnapshot;
}

export interface GameEngineOptions {
  readonly spec: MachineSpec;
  readonly seed: string | number;
  readonly events?: GameEventBus;
  readonly now?: () => number;
  readonly idFactory?: (sequence: number) => string;
  readonly processedLimit?: number;
  readonly snapshot?: GameEngineSnapshot;
}

const DEFAULT_PROCESSED_LIMIT = 200;

function drawHoldColor(draw: LotteryDraw): HoldColor {
  // RUSH holds use stronger signals. Conditional miss probabilities below are
  // derived with Bayes' rule so the configured 1/399 and 1/99 hit rates remain.
  const rush = draw.kind === "rush";
  const signals = [
    { color: "blue", hitShare: 0.5, expectation: rush ? 0.18 : 0.08 },
    { color: "green", hitShare: 0.25, expectation: rush ? 0.35 : 0.2 },
    { color: "red", hitShare: 0.15, expectation: rush ? 0.8 : 0.65 },
    { color: "gold", hitShare: 0.07, expectation: rush ? 0.995 : 0.99 },
    { color: "rainbow", hitShare: 0.02, expectation: rush ? 0.999999 : 0.99999 },
  ] as const;
  // Keep visual randomness independent from the seeded jackpot lottery.
  const roll = Math.random();
  if (draw.outcome === "jackpot") {
    let cumulative = 0;
    for (const signal of signals) {
      cumulative += signal.hitShare;
      if (roll < cumulative) return signal.color;
    }
    return "normal";
  }

  const hitRate = draw.numerator / draw.denominator;
  let cumulative = 0;
  for (const signal of signals) {
    const missColorRate = hitRate * signal.hitShare * (1 - signal.expectation)
      / (signal.expectation * (1 - hitRate));
    cumulative += missColorRate;
    if (roll < cumulative) return signal.color;
  }
  return "normal";
}

/**
 * Composition root for the DOM-free game core.
 *
 * Normal heso entries draw exactly once and store the result on the hold.
 * RUSH right-side entries are resolved immediately: one entry, one 1/99 draw,
 * one ST consumption. Both jackpot kinds store their payout and RUSH entry
 * decision in a PendingJackpot until finishJackpot() is called.
 */
export class GameEngine {
  readonly spec: MachineSpec;
  private readonly bus: GameEventBus;
  private rng: SeededRandom;
  private lottery: LotteryEngine;
  private readonly holds: HoldQueue;
  private readonly rushHolds: HoldQueue;
  private readonly machine: GameStateMachine;
  private readonly now: () => number;
  private readonly processedLimit: number;
  private readonly idFactory?: (sequence: number) => string;
  private readonly seedText: string;

  constructor(options: GameEngineOptions) {
    this.spec = options.spec;
    this.bus = options.events ?? new GameEventBus();
    this.now = options.now ?? (() => Date.now());
    this.processedLimit = options.processedLimit ?? DEFAULT_PROCESSED_LIMIT;
    if (!Number.isInteger(this.processedLimit) || this.processedLimit < 1) {
      throw new RangeError("processedLimit must be a positive integer");
    }
    this.idFactory = options.idFactory;

    const snapshot = options.snapshot;
    if (snapshot) {
      if (snapshot.version !== 2) {
        throw new RangeError(`unsupported game snapshot version: ${String(snapshot.version)}`);
      }
      if (
        snapshot.specId !== options.spec.id ||
        snapshot.specSchemaVersion !== options.spec.schemaVersion
      ) {
        throw new Error("game snapshot belongs to a different machine specification");
      }
    }

    this.seedText = snapshot?.rng.seed ?? String(options.seed);
    this.rng = snapshot ? SeededRandom.fromSnapshot(snapshot.rng) : new SeededRandom(this.seedText);
    this.holds = new HoldQueue({
      limit: options.spec.holdLimit,
      processedLimit: options.processedLimit,
      idFactory: options.idFactory,
      now: this.now,
      snapshot: snapshot?.holds,
    });
    this.rushHolds = new HoldQueue({
      limit: options.spec.holdLimit,
      processedLimit: options.processedLimit,
      idFactory: options.idFactory
        ? (sequence) => `rush-${options.idFactory!(sequence)}`
        : (sequence) => `rush-hold-${String(sequence).padStart(4, "0")}`,
      now: this.now,
      snapshot: snapshot?.rushHolds,
    });
    this.lottery = createLotteryEngine({
      spec: options.spec,
      rng: this.rng,
      drawSequence: snapshot?.lotteryDrawSequence ?? 0,
    });
    this.machine = new GameStateMachine(options.spec, {
      events: this.bus,
      now: this.now,
      snapshot: snapshot?.machine,
    });
  }

  static create(options: GameEngineOptions): GameEngine {
    return new GameEngine(options);
  }

  static fromSnapshot(
    snapshot: GameEngineSnapshot,
    options: Omit<GameEngineOptions, "seed" | "snapshot">,
  ): GameEngine {
    return new GameEngine({ ...options, seed: snapshot.rng.seed, snapshot });
  }

  get seed(): string {
    return this.seedText;
  }

  /** Holds for the currently displayed mode (normal or RUSH). */
  get holdCount(): number {
    return this.usesRushHolds ? this.rushHolds.size : this.holds.size;
  }

  /** Queue contents for the LCD hold-color display. */
  get holdEntries(): readonly HoldEntry[] {
    return this.usesRushHolds ? this.rushHolds.toArray() : this.holds.toArray();
  }

  /** Holds that may be consumed in the current phase. */
  get activeHoldCount(): number {
    if (this.phase === "normal") return this.holds.size;
    if (this.phase === "rush") return this.rushHolds.size;
    return 0;
  }

  get phase(): GamePhase {
    return this.machine.currentPhase;
  }

  get jackpotCount(): number {
    return this.machine.state.jackpotCount;
  }

  get totalPayoutBalls(): number {
    return this.machine.totalPayout;
  }

  get drawCount(): number {
    return this.lottery.drawCount;
  }

  get rushState(): RushState | null {
    return this.machine.rushState;
  }

  get pendingJackpot(): PendingJackpot | null {
    return this.machine.pending;
  }

  get lastResolution(): JackpotResolution | null {
    return this.machine.lastJackpotResolution;
  }

  get lastRushSession(): RushSessionResult | null {
    return this.machine.lastRushResult;
  }

  /** Ball IDs already processed by either the normal or RUSH hold queue. */
  hasProcessedBall(ballId: string): boolean {
    return this.holds.hasBall(ballId) || this.rushHolds.hasBall(ballId);
  }

  /** Whether the LCD should show the RUSH hold queue. */
  private get usesRushHolds(): boolean {
    if (this.phase === "rush") return true;
    return this.phase === "jackpot" && this.machine.pending?.origin === "rush";
  }

  /** Whether right-side counter entries may create RUSH holds. */
  private get rushEntryOpen(): boolean {
    if (!this.spec.states.st.enabled) return false;
    if (this.phase === "rush") return true;
    return this.phase === "jackpot" && this.machine.pending?.origin === "rush";
  }

  on<K extends GameEventName>(name: K, listener: GameEventListener<K>): () => void {
    return this.bus.on(name, listener);
  }

  off<K extends GameEventName>(name: K, listener: GameEventListener<K>): void {
    this.bus.off(name, listener);
  }

  /**
   * Handle a heso entry. Duplicate, full and wrong-phase cases are rejected
   * before any random draw, so they cannot silently advance the lottery.
   */
  handleEntry(event: EntryEvent): EntryOutcome {
    const ballId = event.ballId.trim();
    if (ballId.length === 0 || ballId.length > 80) {
      throw new RangeError("ballId must be between 1 and 80 characters");
    }

    if (this.phase !== "normal") {
      this.bus.emit("hold:rejected", {
        ballId,
        reason: "phase",
        holdCount: this.holds.size,
      });
      return {
        accepted: false,
        duplicate: false,
        full: false,
        phase: true,
        holdCount: this.holds.size,
      };
    }

    if (this.holds.hasBall(ballId)) {
      this.bus.emit("hold:rejected", {
        ballId,
        reason: "duplicate",
        holdCount: this.holds.size,
      });
      return {
        accepted: false,
        duplicate: true,
        full: false,
        phase: false,
        holdCount: this.holds.size,
      };
    }

    if (this.holds.isFull) {
      this.bus.emit("hold:rejected", {
        ballId,
        reason: "full",
        holdCount: this.holds.size,
      });
      return {
        accepted: false,
        duplicate: false,
        full: true,
        phase: false,
        holdCount: this.holds.size,
      };
    }

    const draw = this.lottery.drawNormal();
    const added = this.holds.add({
      ballId,
      source: event.source ?? "normal",
      draw,
      createdAt: event.enteredAt ?? this.now(),
      color: drawHoldColor(draw),
    });

    if (!added.accepted) {
      this.bus.emit("hold:rejected", {
        ballId,
        reason: added.reason,
        holdCount: added.holdCount,
      });
      if (added.reason === "duplicate") {
        return {
          accepted: false,
          duplicate: true,
          full: false,
          phase: false,
          holdCount: added.holdCount,
        };
      }
      return {
        accepted: false,
        duplicate: false,
        full: true,
        phase: false,
        holdCount: added.holdCount,
      };
    }

    this.bus.emit("lottery:drawn", {
      draw,
      ballId,
      holdId: added.entry.id,
    });
    this.bus.emit("hold:added", { hold: added.entry, holdCount: added.holdCount });

    return {
      accepted: true,
      duplicate: false,
      full: false,
      phase: false,
      entry: added.entry,
      draw,
      holdCount: added.holdCount,
    };
  }

  /** Consume the oldest hold. Normal holds are frozen outside the normal phase. */
  consumeHold(): HoldConsumeResult {
    if (this.phase !== "normal") {
      return {
        consumed: false,
        holdCount: this.holds.size,
        reason: "phase",
      };
    }

    const result = this.holds.consume();
    if (result.consumed && result.hold) {
      if (result.hold.draw.outcome === "jackpot") {
        this.beginNormalJackpot(result.hold.draw.drawSequence);
      }
      this.bus.emit("hold:consumed", {
        hold: result.hold,
        holdCount: result.holdCount,
      });
    }
    return result;
  }

  /**
   * Apply the stored jackpot result after the UI presentation. This method
   * never draws, and is safe to call again (it returns null the second time).
   */
  finishJackpot(): JackpotResolution | null {
    const resolution = this.machine.finishJackpot();
    if (!resolution) return null;

    this.bus.emit("jackpot:resolved", { resolution });
    if (resolution.origin === "normal" && resolution.rushEntered) {
      this.bus.emit("rush:entered", {
        spins: resolution.stSpinsRemaining,
        entryCount: this.machine.state.rushEntryCount,
        currentStreak: resolution.currentStreak,
      });
    }
    return resolution;
  }

  /**
   * Add one hold from a right-side counter entry during RUSH.
   *
   * The counter always returns the ball to the player, but the hold only
   * accumulates while the queue has room. The 1/99 draw is stored on the hold
   * and is never redrawn; consuming the hold advances the ST counter.
   *
   * Entries stay open during a RUSH-origin jackpot presentation so balls that
   * land while the reels spin are not silently dropped; they are consumed once
   * the phase returns to RUSH.
   *
   * Returns null for wrong-phase or disabled-RUSH entries.
   */
  handleRushEntry(event: EntryEvent): RushHoldEntryResult | null {
    const ballId = event.ballId.trim();
    if (ballId.length === 0 || ballId.length > 80) {
      throw new RangeError("ballId must be between 1 and 80 characters");
    }
    if (!this.rushEntryOpen) return null;
    if (this.rushHolds.hasBall(ballId)) {
      return { accepted: false, duplicate: true, full: false, holdCount: this.rushHolds.size };
    }
    if (this.rushHolds.isFull) {
      // Remember the ball so a repeated event cannot fill a later slot, but do
      // not advance the lottery for a hold that cannot be stored.
      this.rushHolds.markSeen(ballId);
      return { accepted: false, duplicate: false, full: true, holdCount: this.rushHolds.size };
    }

    const draw = this.lottery.drawRush();
    const added = this.rushHolds.add({
      ballId,
      source: "right",
      draw,
      createdAt: event.enteredAt ?? this.now(),
      color: drawHoldColor(draw),
    });
    if (!added.accepted) {
      return {
        accepted: false,
        duplicate: added.reason === "duplicate",
        full: added.reason === "full",
        holdCount: added.holdCount,
      };
    }
    return {
      accepted: true,
      duplicate: false,
      full: false,
      holdCount: added.holdCount,
      hold: added.entry,
      draw,
    };
  }

  /**
   * Consume one RUSH hold. A miss uses one ST spin; a jackpot stores its
   * payout and resets ST to the full count after the presentation. When the
   * last ST spin is used, any remaining RUSH holds are discarded.
   *
   * Returns null outside RUSH or when no hold is waiting.
   */
  consumeRushHold(): RushSpinResult | null {
    if (this.phase !== "rush") return null;
    const consumed = this.rushHolds.consume();
    if (!consumed.consumed || !consumed.hold) return null;

    const hold = consumed.hold;
    const at = this.now();

    if (hold.draw.outcome === "miss") {
      const miss = this.machine.resolveRushMiss();
      const result: RushSpinResult = {
        ballId: hold.ballId,
        holdColor: hold.color,
        outcome: "miss",
        payoutBalls: 0,
        payoutIndex: null,
        spinsRemaining: miss.spinsRemaining,
        rushJackpotCount: this.machine.state.rushJackpotCount,
        currentStreak: this.machine.state.currentStreak,
        rushEnded: miss.rushEnded,
        jackpotSequence: null,
        at,
      };
      this.bus.emit("rush:spin", { result });
      if (miss.rushEnded) {
        this.rushHolds.discardPending();
      }
      if (miss.session) {
        this.bus.emit("rush:ended", { session: miss.session });
      }
      return result;
    }

    const payout = this.lottery.drawRushPayout(this.spec.states.st.payouts);
    const sequence = this.machine.state.jackpotCount + 1;
    const pending: PendingJackpot = {
      origin: "rush",
      payoutBalls: payout.payoutBalls,
      payoutIndex: payout.weightIndex,
      rushEntered: null,
      sequence,
      at,
      stSpinsBefore: this.machine.state.rushSpinsRemaining,
    };
    this.machine.beginJackpot(pending);

    const result: RushSpinResult = {
      ballId: hold.ballId,
      holdColor: hold.color,
      outcome: "jackpot",
      payoutBalls: payout.payoutBalls,
      payoutIndex: payout.weightIndex,
      spinsRemaining: this.machine.state.rushSpinsRemaining,
      rushJackpotCount: this.machine.state.rushJackpotCount,
      currentStreak: this.machine.state.currentStreak,
      rushEnded: false,
      jackpotSequence: sequence,
      at,
    };
    this.bus.emit("rush:spin", { result });
    return result;
  }

  /**
   * Debug-only helper for UI testing. Simulates a first jackpot whose RUSH
   * CHANCE succeeds, skipping the 1/10 draw. Remove together with the debug
   * panel once testing is finished.
   */
  debugStartRush(): JackpotResolution | null {
    if (!this.debugStartRushPending()) return null;
    return this.finishJackpot();
  }

  /** Debug-only: stage the guaranteed first-hit success before its payout animation. */
  debugStartRushPending(): PendingJackpot | null {
    if (this.phase !== "normal" || !this.spec.states.st.enabled) return null;
    const pending: PendingJackpot = {
      origin: "normal",
      payoutBalls: this.spec.states.st.chancePayouts.success,
      payoutIndex: null,
      rushEntered: true,
      sequence: this.machine.state.jackpotCount + 1,
      at: this.now(),
      stSpinsBefore: this.machine.state.rushSpinsRemaining,
    };
    this.machine.beginJackpot(pending);
    return pending;
  }

  /** Debug-only: begin a normal first jackpot and leave its RUSH CHANCE pending. */
  debugStartFirstHit(): PendingJackpot | null {
    if (this.phase !== "normal" || !this.spec.states.st.enabled) return null;
    const st = this.spec.states.st;
    const chance = this.lottery.drawRushEntry(st.entryRate);
    const pending: PendingJackpot = {
      origin: "normal",
      payoutBalls: chance.entered ? st.chancePayouts.success : st.chancePayouts.miss,
      payoutIndex: null,
      rushEntered: chance.entered,
      sequence: this.machine.state.jackpotCount + 1,
      at: this.now(),
      stSpinsBefore: this.machine.state.rushSpinsRemaining,
    };
    this.machine.beginJackpot(pending);
    return pending;
  }

  /** Rebuild from a snapshot, or start a fresh deterministic game. */
  reset(seed: string | number = this.seedText): void {
    this.rng = new SeededRandom(seed);
    this.lottery = createLotteryEngine({ spec: this.spec, rng: this.rng });
    this.holds.clear();
    this.rushHolds.clear();
    this.machine.reset();
  }

  snapshot(): GameEngineSnapshot {
    return {
      version: 2,
      specId: this.spec.id,
      specSchemaVersion: this.spec.schemaVersion,
      rng: this.rng.snapshot(),
      holds: this.holds.snapshot(),
      rushHolds: this.rushHolds.snapshot(),
      lotteryDrawSequence: this.lottery.drawCount,
      machine: this.machine.snapshot(),
    };
  }

  /** Options needed to rebuild this engine (used by the browser adapter). */
  createOptions(): GameEngineOptions {
    return {
      spec: this.spec,
      seed: this.seedText,
      events: this.bus,
      now: this.now,
      idFactory: this.idFactory,
      processedLimit: this.processedLimit,
    };
  }

  /**
   * A normal jackpot always runs through RUSH CHANCE. The same 1/10 draw that
   * decides RUSH entry also selects the payout: success pays the RUSH reward,
   * a miss pays the smaller reward and returns to normal.
   */
  private beginNormalJackpot(drawSequence: number): void {
    const st = this.spec.states.st;
    const sequence = this.machine.state.jackpotCount + 1;
    let payoutBalls = this.spec.payout.jackpotBalls;
    let rushEntered = false;

    if (st.enabled) {
      const chance = this.lottery.drawRushEntry(st.entryRate);
      rushEntered = chance.entered;
      payoutBalls = chance.entered
        ? st.chancePayouts.success
        : st.chancePayouts.miss;
    }

    const pending: PendingJackpot = {
      origin: "normal",
      payoutBalls,
      payoutIndex: null,
      rushEntered,
      sequence,
      at: this.now(),
      stSpinsBefore: this.machine.state.rushSpinsRemaining,
    };
    this.machine.beginJackpot(pending);
    // The normal draw sequence is retained for audit; the RUSH CHANCE decision
    // is stored in the pending jackpot through its boolean result.
    void drawSequence;
  }
}
