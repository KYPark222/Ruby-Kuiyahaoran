import type { GamePhase, JackpotOrigin, RushSessionResult } from "../types";

/**
 * Session analytics for the dashboard.
 *
 * This module is deliberately DOM-free. It only models the player-facing
 * accounting rules (balls, investment, payouts, jackpot and RUSH history) so
 * the browser adapter and tests can use the same implementation.
 */

export type JackpotKind = "normal" | "rush" | "lush";

export interface JackpotRecord {
  readonly id: string;
  readonly at: number;
  readonly roundCount: number;
  readonly payoutBalls: number;
  readonly kind: JackpotKind;
  readonly origin: JackpotOrigin;
  readonly rushEntered: boolean | null;
  readonly stSpinsRemaining: number | null;
  readonly currentStreak: number;
  /** Spins since the previous jackpot, for the data-lamp history chart. */
  readonly spinsToJackpot?: number;
  /** Core jackpot sequence, used to make recording idempotent. */
  readonly sequence: number;
}

export interface RushSessionRecord {
  readonly id: string;
  readonly at: number;
  readonly startedAt: number;
  readonly sequence: number;
  readonly jackpotCount: number;
  readonly payoutBalls: number;
  readonly finalStreak: number;
}

export interface BalancePoint {
  readonly at: number;
  readonly balanceYen: number;
  readonly differenceBalls: number;
}

export interface SessionStatsSnapshot {
  readonly version: 2;
  /** Seed of the game core this ledger belongs to. */
  readonly sessionKey: string | null;
  readonly startedAt: number;
  readonly investedYen: number;
  readonly payoutBalls: number;
  readonly launchedBalls: number;
  /** Balls returned to the tray by a RUSH award entry. Omitted in older v2 snapshots. */
  readonly returnedBalls?: number;
  readonly normalSpins: number;
  readonly rushSpins: number;
  readonly lushSpins: number;
  readonly firstHits: number;
  readonly rushEntries: number;
  readonly rushEnds: number;
  readonly rushJackpots: number;
  readonly lushEntries: number;
  readonly currentStreak: number;
  readonly maxStreak: number;
  readonly maxRushStreak: number;
  readonly rushSessionsWithJackpot: number;
  readonly jackpotCount: number;
  readonly lastJackpotKind: JackpotKind | null;
  readonly lastRecordedJackpotSequence: number;
  readonly lastRecordedRushEndSequence: number;
  readonly jackpots: readonly JackpotRecord[];
  readonly rushSessions: readonly RushSessionRecord[];
  readonly balanceHistory: readonly BalancePoint[];
  readonly lastChartPointAt: number;
}

export interface SessionStatsMetrics {
  readonly investedYen: number;
  readonly purchasedBalls: number;
  readonly payoutBalls: number;
  readonly launchedBalls: number;
  readonly returnedBalls: number;
  readonly currentBalls: number;
  readonly differenceBalls: number;
  readonly balanceYen: number;
  readonly normalSpins: number;
  readonly rushSpins: number;
  readonly lushSpins: number;
  readonly firstHits: number;
  readonly rushEntries: number;
  readonly rushEnds: number;
  readonly rushJackpots: number;
  readonly lushEntries: number;
  readonly currentStreak: number;
  readonly maxStreak: number;
  readonly maxRushStreak: number;
  readonly jackpotCount: number;
  readonly averageRushJackpots: number;
  readonly rushContinuationRatePercent: number | null;
}

export interface SessionJackpotInput {
  /** Core jackpot sequence. When supplied, duplicate sequences are ignored. */
  readonly sequence?: number;
  readonly roundCount: number;
  readonly payoutBalls: number;
  /** True when payoutBalls were already credited incrementally during rounds. */
  readonly payoutAlreadyCredited?: boolean;
  readonly origin?: JackpotOrigin;
  readonly phase?: GamePhase;
  readonly rushEntered?: boolean | null;
  readonly stSpinsRemaining?: number | null;
  readonly spinsToJackpot?: number;
  readonly at?: number;
}

export interface SessionStatsOptions {
  /** Money loaded when the session starts. Defaults to ¥0 (0 balls). */
  readonly initialInvestmentYen?: number;
  /** Amount added by the 追加投資 button. Defaults to ¥1,000. */
  readonly investmentUnitYen?: number;
  /** Exchange value of one ball. Defaults to ¥4. */
  readonly yenPerBall?: number;
  /** Minimum time between chart samples. Defaults to 5 seconds. */
  readonly chartSampleMs?: number;
  /** Maximum chart points retained. Defaults to 360. */
  readonly chartPointLimit?: number;
  /** Maximum jackpot history rows retained. Defaults to 20. */
  readonly historyLimit?: number;
  readonly now?: () => number;
  readonly snapshot?: SessionStatsSnapshot;
}

export const DEFAULT_INITIAL_INVESTMENT_YEN = 0;
export const DEFAULT_INVESTMENT_UNIT_YEN = 1000;
export const DEFAULT_YEN_PER_BALL = 4;
export const DEFAULT_CHART_SAMPLE_MS = 5000;
export const DEFAULT_CHART_POINT_LIMIT = 360;
export const DEFAULT_HISTORY_LIMIT = 20;

const JACKPOT_KINDS: readonly JackpotKind[] = ["normal", "rush", "lush"];

export class SessionStats {
  private readonly initialInvestmentYen: number;
  private readonly investmentUnitYen: number;
  private readonly yenPerBall: number;
  private readonly chartSampleMs: number;
  private readonly chartPointLimit: number;
  private readonly historyLimit: number;
  private readonly now: () => number;

  private sessionKeyValue: string | null = null;
  private startedAt = 0;
  private investedYen = 0;
  private payoutBalls = 0;
  private launchedBalls = 0;
  private returnedBalls = 0;
  private normalSpins = 0;
  private rushSpins = 0;
  private lushSpins = 0;
  private firstHits = 0;
  private rushEntries = 0;
  private rushEnds = 0;
  private rushJackpots = 0;
  private lushEntries = 0;
  private currentStreak = 0;
  private maxStreak = 0;
  private maxRushStreak = 0;
  private rushSessionsWithJackpot = 0;
  private jackpotCount = 0;
  private lastJackpotKind: JackpotKind | null = null;
  private lastRecordedJackpotSequence = 0;
  private lastRecordedRushEndSequence = 0;
  private jackpots: JackpotRecord[] = [];
  private rushSessions: RushSessionRecord[] = [];
  private balanceHistory: BalancePoint[] = [];
  private lastChartPointAt = 0;

  constructor(options: SessionStatsOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.yenPerBall = positiveInteger(options.yenPerBall ?? DEFAULT_YEN_PER_BALL, "yenPerBall");
    this.investmentUnitYen = positiveInteger(
      options.investmentUnitYen ?? DEFAULT_INVESTMENT_UNIT_YEN,
      "investmentUnitYen",
    );
    this.initialInvestmentYen = nonNegativeInteger(
      options.initialInvestmentYen ?? DEFAULT_INITIAL_INVESTMENT_YEN,
      "initialInvestmentYen",
    );
    this.chartSampleMs = nonNegativeInteger(
      options.chartSampleMs ?? DEFAULT_CHART_SAMPLE_MS,
      "chartSampleMs",
    );
    this.chartPointLimit = positiveInteger(
      options.chartPointLimit ?? DEFAULT_CHART_POINT_LIMIT,
      "chartPointLimit",
    );
    this.historyLimit = positiveInteger(
      options.historyLimit ?? DEFAULT_HISTORY_LIMIT,
      "historyLimit",
    );

    if (options.snapshot) {
      this.restore(options.snapshot);
    } else {
      this.reset();
    }
  }

  static fromSnapshot(
    snapshot: SessionStatsSnapshot,
    options: Omit<SessionStatsOptions, "snapshot"> = {},
  ): SessionStats {
    return new SessionStats({ ...options, snapshot });
  }

  get investedYenTotal(): number {
    return this.investedYen;
  }

  get unitYen(): number {
    return this.investmentUnitYen;
  }

  get sessionKey(): string | null {
    return this.sessionKeyValue;
  }

  /** Derived, display-ready numbers. */
  metrics(): SessionStatsMetrics {
    const purchasedBalls = Math.floor(this.investedYen / this.yenPerBall);
    const differenceBalls = this.payoutBalls + this.returnedBalls - this.launchedBalls;
    return {
      investedYen: this.investedYen,
      purchasedBalls,
      payoutBalls: this.payoutBalls,
      launchedBalls: this.launchedBalls,
      returnedBalls: this.returnedBalls,
      currentBalls: Math.max(0, purchasedBalls + this.payoutBalls + this.returnedBalls - this.launchedBalls),
      differenceBalls,
      balanceYen: differenceBalls * this.yenPerBall,
      normalSpins: this.normalSpins,
      rushSpins: this.rushSpins,
      lushSpins: this.lushSpins,
      firstHits: this.firstHits,
      rushEntries: this.rushEntries,
      rushEnds: this.rushEnds,
      rushJackpots: this.rushJackpots,
      lushEntries: this.lushEntries,
      currentStreak: this.currentStreak,
      maxStreak: this.maxStreak,
      maxRushStreak: this.maxRushStreak,
      jackpotCount: this.jackpotCount,
      averageRushJackpots: this.rushEnds === 0 ? 0 : this.rushJackpots / this.rushEnds,
      rushContinuationRatePercent:
        this.rushEnds === 0 ? null : (this.rushSessionsWithJackpot / this.rushEnds) * 100,
    };
  }

  /**
   * Bind the ledger to the current core seed. A different seed means the
   * previous session belongs to another game and is discarded.
   */
  bindSession(sessionKey: string): void {
    const key = sessionKey.trim();
    if (key.length === 0) throw new RangeError("sessionKey must not be blank");
    if (this.sessionKeyValue !== null && this.sessionKeyValue !== key) {
      this.reset();
    }
    this.sessionKeyValue = key;
  }

  /** Record one or more launched balls. */
  recordLaunch(count = 1): void {
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError("launch count must be a positive integer");
    }
    this.launchedBalls += count;
    this.maybeRecordBalancePoint(this.now());
  }

  /**
   * Record balls returned to the tray. During RUSH every ball that enters the
   * right award comes back to the player, so this counter offsets launches
   * without inflating the payout total.
   */
  recordReturn(count = 1): void {
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError("return count must be a positive integer");
    }
    this.returnedBalls += count;
    this.maybeRecordBalancePoint(this.now());
  }

  /** Credit payout balls as an attacker entry is consumed. */
  recordPayout(count: number): void {
    if (!Number.isInteger(count) || count < 1) {
      throw new RangeError("payout count must be a positive integer");
    }
    this.payoutBalls += count;
    this.maybeRecordBalancePoint(this.now());
  }

  /** Record a processed spin. RUSH and LUSH spins are separated from normal spins. */
  recordSpin(phase: GamePhase = "normal"): void {
    if (phase === "rush") {
      this.rushSpins += 1;
    } else if (phase === "lush") {
      this.lushSpins += 1;
    } else {
      this.normalSpins += 1;
    }
  }

  /**
   * Record a resolved jackpot. When the core sequence is supplied, the same
   * resolution is applied at most once, which makes reload reconciliation safe.
   * Returns null for duplicates.
   */
  recordJackpot(input: SessionJackpotInput): JackpotRecord | null {
    const roundCount = nonNegativeInteger(input.roundCount, "roundCount");
    const payoutBalls = nonNegativeInteger(input.payoutBalls, "payoutBalls");
    const at = finiteNumber(input.at ?? this.now(), "jackpot timestamp");
    const sequence =
      input.sequence === undefined
        ? this.lastRecordedJackpotSequence + 1
        : positiveInteger(input.sequence, "jackpot sequence");
    const kind = jackpotKindForOrigin(input.origin, input.phase);
    const origin: JackpotOrigin = input.origin ?? kind;

    if (sequence <= this.lastRecordedJackpotSequence) return null;

    if (kind === "normal") {
      this.firstHits += 1;
      this.currentStreak = 1;
      if (input.rushEntered === true) this.rushEntries += 1;
    } else if (kind === "rush") {
      this.rushJackpots += 1;
      this.currentStreak += 1;
    } else {
      this.currentStreak += 1;
      if (this.lastJackpotKind !== "lush") this.lushEntries += 1;
    }
    this.maxStreak = Math.max(this.maxStreak, this.currentStreak);
    if (kind === "rush") {
      this.maxRushStreak = Math.max(this.maxRushStreak, this.currentStreak);
    }

    if (input.payoutAlreadyCredited !== true) this.payoutBalls += payoutBalls;
    this.jackpotCount = Math.max(this.jackpotCount + 1, sequence);
    this.lastRecordedJackpotSequence = sequence;
    const record: JackpotRecord = {
      id: `jackpot-${String(this.jackpotCount).padStart(4, "0")}`,
      at,
      roundCount,
      payoutBalls,
      kind,
      origin,
      rushEntered: input.rushEntered ?? null,
      stSpinsRemaining:
        input.stSpinsRemaining === undefined || input.stSpinsRemaining === null
          ? null
          : nonNegativeInteger(input.stSpinsRemaining, "stSpinsRemaining"),
      currentStreak: this.currentStreak,
      ...(input.spinsToJackpot === undefined
        ? {}
        : { spinsToJackpot: nonNegativeInteger(input.spinsToJackpot, "spinsToJackpot") }),
      sequence,
    };
    this.jackpots = [record, ...this.jackpots].slice(0, this.historyLimit);
    this.lastJackpotKind = kind;
    this.maybeRecordBalancePoint(at, true);
    return record;
  }

  /**
   * Record a completed RUSH session. Deduplicated by the core session sequence.
   */
  recordRushEnd(session: RushSessionResult): RushSessionRecord | null {
    const sequence = positiveInteger(session.sequence, "RUSH session sequence");
    if (sequence <= this.lastRecordedRushEndSequence) return null;

    const startedAt = finiteNumber(session.startedAt, "RUSH session startedAt");
    const endedAt = finiteNumber(session.endedAt, "RUSH session endedAt");
    const jackpotCount = nonNegativeInteger(session.jackpotCount, "RUSH session jackpotCount");
    const payoutBalls = nonNegativeInteger(session.payoutBalls, "RUSH session payoutBalls");
    const finalStreak = nonNegativeInteger(session.finalStreak, "RUSH session finalStreak");

    this.lastRecordedRushEndSequence = sequence;
    this.rushEnds += 1;
    if (jackpotCount > 0) this.rushSessionsWithJackpot += 1;
    this.maxRushStreak = Math.max(this.maxRushStreak, finalStreak);

    const record: RushSessionRecord = {
      id: `rush-${String(sequence).padStart(4, "0")}`,
      at: endedAt,
      startedAt,
      sequence,
      jackpotCount,
      payoutBalls,
      finalStreak,
    };
    this.rushSessions = [record, ...this.rushSessions].slice(0, this.historyLimit);
    this.maybeRecordBalancePoint(endedAt, true);
    return record;
  }

  /** Add money to the session. The unit is configurable, default ¥1,000. */
  addInvestment(yen = this.investmentUnitYen): void {
    const amount = positiveInteger(yen, "investment amount");
    this.investedYen += amount;
    this.maybeRecordBalancePoint(this.now());
  }

  reset(): void {
    this.startedAt = this.now();
    this.investedYen = this.initialInvestmentYen;
    this.payoutBalls = 0;
    this.launchedBalls = 0;
    this.returnedBalls = 0;
    this.normalSpins = 0;
    this.rushSpins = 0;
    this.lushSpins = 0;
    this.firstHits = 0;
    this.rushEntries = 0;
    this.rushEnds = 0;
    this.rushJackpots = 0;
    this.lushEntries = 0;
    this.currentStreak = 0;
    this.maxStreak = 0;
    this.maxRushStreak = 0;
    this.rushSessionsWithJackpot = 0;
    this.jackpotCount = 0;
    this.lastJackpotKind = null;
    this.lastRecordedJackpotSequence = 0;
    this.lastRecordedRushEndSequence = 0;
    this.jackpots = [];
    this.rushSessions = [];
    this.balanceHistory = [this.makeBalancePoint(this.startedAt)];
    this.lastChartPointAt = this.startedAt;
  }

  snapshot(): SessionStatsSnapshot {
    return {
      version: 2,
      sessionKey: this.sessionKeyValue,
      startedAt: this.startedAt,
      investedYen: this.investedYen,
      payoutBalls: this.payoutBalls,
      launchedBalls: this.launchedBalls,
      returnedBalls: this.returnedBalls,
      normalSpins: this.normalSpins,
      rushSpins: this.rushSpins,
      lushSpins: this.lushSpins,
      firstHits: this.firstHits,
      rushEntries: this.rushEntries,
      rushEnds: this.rushEnds,
      rushJackpots: this.rushJackpots,
      lushEntries: this.lushEntries,
      currentStreak: this.currentStreak,
      maxStreak: this.maxStreak,
      maxRushStreak: this.maxRushStreak,
      rushSessionsWithJackpot: this.rushSessionsWithJackpot,
      jackpotCount: this.jackpotCount,
      lastJackpotKind: this.lastJackpotKind,
      lastRecordedJackpotSequence: this.lastRecordedJackpotSequence,
      lastRecordedRushEndSequence: this.lastRecordedRushEndSequence,
      jackpots: this.jackpots.map((record) => ({ ...record })),
      rushSessions: this.rushSessions.map((record) => ({ ...record })),
      balanceHistory: this.balanceHistory.map((point) => ({ ...point })),
      lastChartPointAt: this.lastChartPointAt,
    };
  }

  private maybeRecordBalancePoint(at: number, force = false): void {
    const metrics = this.metrics();
    const last = this.balanceHistory[this.balanceHistory.length - 1];
    const changed = !last || last.balanceYen !== metrics.balanceYen;

    if (!force) {
      if (!changed) return;
      if (last && at - this.lastChartPointAt < this.chartSampleMs) return;
    }

    this.balanceHistory.push(this.makeBalancePoint(at));
    this.lastChartPointAt = at;

    if (this.balanceHistory.length > this.chartPointLimit) {
      // Preserve the session start and discard the oldest intermediate sample.
      const first = this.balanceHistory[0];
      this.balanceHistory = first
        ? [first, ...this.balanceHistory.slice(2)]
        : this.balanceHistory.slice(-this.chartPointLimit);
    }
  }

  private makeBalancePoint(at: number): BalancePoint {
    const metrics = this.metrics();
    return {
      at,
      balanceYen: metrics.balanceYen,
      differenceBalls: metrics.differenceBalls,
    };
  }

  private restore(snapshot: SessionStatsSnapshot): void {
    if (snapshot.version !== 2) {
      throw new RangeError(
        `unsupported session stats snapshot version: ${String(snapshot.version)}`,
      );
    }

    if (snapshot.sessionKey !== null && typeof snapshot.sessionKey !== "string") {
      throw new RangeError("session stats snapshot contains an invalid sessionKey");
    }
    this.sessionKeyValue = snapshot.sessionKey;

    this.startedAt = finiteNumber(snapshot.startedAt, "startedAt");
    this.investedYen = nonNegativeInteger(snapshot.investedYen, "investedYen");
    this.payoutBalls = nonNegativeInteger(snapshot.payoutBalls, "payoutBalls");
    this.launchedBalls = nonNegativeInteger(snapshot.launchedBalls, "launchedBalls");
    this.returnedBalls = nonNegativeInteger(snapshot.returnedBalls ?? 0, "returnedBalls");
    this.normalSpins = nonNegativeInteger(snapshot.normalSpins, "normalSpins");
    this.rushSpins = nonNegativeInteger(snapshot.rushSpins, "rushSpins");
    this.lushSpins = nonNegativeInteger(snapshot.lushSpins, "lushSpins");
    this.firstHits = nonNegativeInteger(snapshot.firstHits, "firstHits");
    this.rushEntries = nonNegativeInteger(snapshot.rushEntries, "rushEntries");
    this.rushEnds = nonNegativeInteger(snapshot.rushEnds, "rushEnds");
    this.rushJackpots = nonNegativeInteger(snapshot.rushJackpots, "rushJackpots");
    this.lushEntries = nonNegativeInteger(snapshot.lushEntries, "lushEntries");
    this.currentStreak = nonNegativeInteger(snapshot.currentStreak, "currentStreak");
    this.maxStreak = nonNegativeInteger(snapshot.maxStreak, "maxStreak");
    this.maxRushStreak = nonNegativeInteger(snapshot.maxRushStreak, "maxRushStreak");
    this.rushSessionsWithJackpot = nonNegativeInteger(
      snapshot.rushSessionsWithJackpot,
      "rushSessionsWithJackpot",
    );
    this.jackpotCount = nonNegativeInteger(snapshot.jackpotCount, "jackpotCount");
    this.lastRecordedJackpotSequence = nonNegativeInteger(
      snapshot.lastRecordedJackpotSequence,
      "lastRecordedJackpotSequence",
    );
    this.lastRecordedRushEndSequence = nonNegativeInteger(
      snapshot.lastRecordedRushEndSequence,
      "lastRecordedRushEndSequence",
    );
    this.lastChartPointAt = finiteNumber(snapshot.lastChartPointAt, "lastChartPointAt");

    if (snapshot.lastJackpotKind !== null && !JACKPOT_KINDS.includes(snapshot.lastJackpotKind)) {
      throw new RangeError("session stats snapshot contains an unknown jackpot kind");
    }
    this.lastJackpotKind = snapshot.lastJackpotKind;

    this.jackpots = snapshot.jackpots.map((record) => this.restoreJackpot(record));
    this.rushSessions = snapshot.rushSessions.map((record) => this.restoreRushSession(record));
    this.balanceHistory = snapshot.balanceHistory.map((point) => this.restoreBalancePoint(point));
    if (this.balanceHistory.length === 0) {
      this.balanceHistory = [this.makeBalancePoint(this.startedAt)];
      this.lastChartPointAt = this.startedAt;
    }
  }

  private restoreJackpot(record: JackpotRecord): JackpotRecord {
    if (!JACKPOT_KINDS.includes(record.kind)) {
      throw new RangeError("session stats snapshot contains an unknown jackpot kind");
    }
    if (typeof record.id !== "string" || record.id.length === 0) {
      throw new RangeError("session stats snapshot contains an invalid jackpot id");
    }
    if (record.rushEntered !== null && typeof record.rushEntered !== "boolean") {
      throw new RangeError("session stats snapshot contains an invalid rushEntered value");
    }
    return {
      id: record.id,
      at: finiteNumber(record.at, "jackpot at"),
      roundCount: nonNegativeInteger(record.roundCount, "jackpot roundCount"),
      payoutBalls: nonNegativeInteger(record.payoutBalls, "jackpot payoutBalls"),
      kind: record.kind,
      origin: record.origin === "rush" || record.origin === "lush" ? record.origin : "normal",
      rushEntered: record.rushEntered,
      stSpinsRemaining:
        record.stSpinsRemaining === null
          ? null
          : nonNegativeInteger(record.stSpinsRemaining, "jackpot stSpinsRemaining"),
      currentStreak: nonNegativeInteger(record.currentStreak, "jackpot currentStreak"),
      ...(record.spinsToJackpot === undefined
        ? {}
        : { spinsToJackpot: nonNegativeInteger(record.spinsToJackpot, "jackpot spinsToJackpot") }),
      sequence: nonNegativeInteger(record.sequence, "jackpot sequence"),
    };
  }

  private restoreRushSession(record: RushSessionRecord): RushSessionRecord {
    if (typeof record.id !== "string" || record.id.length === 0) {
      throw new RangeError("session stats snapshot contains an invalid RUSH session id");
    }
    return {
      id: record.id,
      at: finiteNumber(record.at, "RUSH session at"),
      startedAt: finiteNumber(record.startedAt, "RUSH session startedAt"),
      sequence: nonNegativeInteger(record.sequence, "RUSH session sequence"),
      jackpotCount: nonNegativeInteger(record.jackpotCount, "RUSH session jackpotCount"),
      payoutBalls: nonNegativeInteger(record.payoutBalls, "RUSH session payoutBalls"),
      finalStreak: nonNegativeInteger(record.finalStreak, "RUSH session finalStreak"),
    };
  }

  private restoreBalancePoint(point: BalancePoint): BalancePoint {
    return {
      at: finiteNumber(point.at, "balance point at"),
      balanceYen: finiteNumber(point.balanceYen, "balance point balanceYen"),
      differenceBalls: finiteNumber(point.differenceBalls, "balance point differenceBalls"),
    };
  }
}

export function jackpotKindForPhase(phase?: GamePhase): JackpotKind {
  if (phase === "rush") return "rush";
  if (phase === "lush") return "lush";
  return "normal";
}

export function jackpotKindForOrigin(
  origin?: JackpotOrigin,
  phase?: GamePhase,
): JackpotKind {
  if (origin === "rush" || origin === "lush") return origin;
  return jackpotKindForPhase(phase);
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`);
  }
  return value;
}

function nonNegativeInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`);
  }
  return value;
}

function finiteNumber(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  return value;
}
