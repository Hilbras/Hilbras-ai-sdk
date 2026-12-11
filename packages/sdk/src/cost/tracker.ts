/**
 * @hilbras/sdk — Budget Tracker with Atomic Reservations
 *
 * Tracks costs and enforces budgets using a reservation-based model.
 * Prevents concurrent requests from collectively exceeding the budget
 * by requiring an atomic check+reserve before execution.
 *
 * Lifecycle: RESERVE → EXECUTE → SETTLE (actual > estimated releases delta)
 *
 * Usage:
 *   const tracker = new BudgetTracker({ sessionBudget: 1.00 });
 *   const reservation = tracker.reserve("req_1", 0.60);
 *   // ... execute request ...
 *   tracker.settle("req_1", 0.45); // actual < reserved → refund $0.15
 *   // OR
 *   tracker.release("req_1"); // failed before execution → release all
 */

import type { CostEvent, CostReport, BudgetConfig } from "./types.js";
import { estimateCost } from "../tokens/counter.js";

export interface Reservation {
  id: string;
  amount: number;
  timestamp: number;
}

/** Soft cap for retained cost events; the buffer is trimmed to this size. */
const MAX_COST_EVENTS = 10_000;

export class BudgetTracker {
  private _events: CostEvent[] = [];
  private _budget: BudgetConfig;
  private _totalActual = 0;
  private _totalReserved = 0;
  private _totalEstimated = 0;
  private _reservations = new Map<string, Reservation>();
  private _byProvider: Record<string, { estimated: number; actual: number; requests: number }> = Object.create(null);
  private _byPhase: Record<string, number> = Object.create(null);
  private _budgetWarningFired = false;
  private _budgetExceededFired = false;

  constructor(budget?: BudgetConfig) {
    this._budget = budget ?? {};
  }

  /**
   * Default output-token allowance used when a caller does not supply one.
   * Chosen to be conservative enough that output-heavy models are not
   * systematically under-reserved, without making every short reply look
   * expensive. Override via `BudgetConfig.estimatedOutputTokens`.
   */
  static readonly DEFAULT_ESTIMATED_OUTPUT_TOKENS = 256;

  /**
   * Estimate cost before execution.
   *
   * `outputTokens` should be the caller's declared bound (`maxTokens`) when
   * they supplied one — that is the only figure that actually caps output.
   * When omitted, the configured `estimatedOutputTokens` allowance is used.
   *
   * Note that a reservation is a pre-flight guess and a request can settle for
   * more than it reserved when the provider emits more output than assumed, so
   * `sessionBudget` bounds *decisions*, not billing. See docs/cost-and-budget.md.
   */
  estimate(model: string, provider: string, inputTokens: number, outputTokens?: number): number {
    const assumedOutput =
      outputTokens ?? this._budget.estimatedOutputTokens ?? BudgetTracker.DEFAULT_ESTIMATED_OUTPUT_TOKENS;
    // Distinct treatments, both required:
    //   - non-finite (NaN/Infinity) would poison the running total, so fall back
    //     to the default allowance;
    //   - negative is a caller error that the documented contract maps to zero
    //     cost, so clamp rather than substituting a default.
    const safeOutput = Number.isFinite(assumedOutput)
      ? Math.max(0, assumedOutput)
      : BudgetTracker.DEFAULT_ESTIMATED_OUTPUT_TOKENS;
    const safeInput = Number.isFinite(inputTokens) ? Math.max(0, inputTokens) : 0;
    /*
     * Token cost only. A per-unit row (image, second, character) would otherwise
     * contribute its **one-unit floor** here, and the caller adds the real unit
     * count on top — which double-charged $0.04 for a 3-image request
     * ($0.16 instead of $0.12). The caller owns the unit count; this method owns
     * the tokens.
     */
    const result = estimateCost(safeInput, safeOutput, provider, model, 0);
    const tokenOnly = result.inputCost + result.outputCost;
    return tokenOnly;
  }

  /**
   * Check if a request would exceed the per-request budget.
   */
  wouldExceedBudget(estimatedCost: number): boolean {
    if (this._budget.perRequestBudget == null) return false;
    return estimatedCost > this._budget.perRequestBudget;
  }

  /**
   * Check if the session budget is exhausted.
   * Uses committed cost (reserved + actual) for accurate enforcement.
   */
  isBudgetExhausted(): boolean {
    if (this._budget.sessionBudget == null) return false;
    const committed = this._totalActual + this._totalReserved;
    return committed >= this._budget.sessionBudget;
  }

  /**
   * Atomically check and reserve budget.
   * Returns the reservation if successful, null if budget exceeded.
   *
   * This is synchronous — no await between check and reserve.
   * In JavaScript's single-threaded event loop, this is atomic.
   */
  reserve(requestId: string, estimatedCost: number): Reservation | null {
    if (estimatedCost < 0 || !Number.isFinite(estimatedCost)) return null;

    // Reject duplicate IDs — prevents orphaned reservations
    if (this._reservations.has(requestId)) {
      throw new Error(`Duplicate reservation ID: ${requestId}`);
    }

    // Per-request check
    if (this.wouldExceedBudget(estimatedCost)) return null;

    // Session check — committed = actual + reserved
    if (this._budget.sessionBudget != null) {
      const committed = this._totalActual + this._totalReserved;
      if (committed + estimatedCost > this._budget.sessionBudget) return null;
    }

    // Atomic reservation
    const reservation: Reservation = { id: requestId, amount: estimatedCost, timestamp: Date.now() };
    this._reservations.set(requestId, reservation);
    this._totalReserved += estimatedCost;
    this._totalEstimated += estimatedCost;

    return reservation;
  }

  /**
   * Settle a reservation with actual cost.
   * Releases the difference if actual < reserved.
   * If actual > reserved, consumes additional budget.
   */
  settle(requestId: string, actualCost: number, event: Omit<CostEvent, "timestamp" | "estimatedCost" | "actualCost" | "requestId">): void {
    const reservation = this._reservations.get(requestId);
    if (!reservation) return;

    // Guard against invalid actual cost — clamp negative/NaN to 0, cap Infinity at session budget
    const safeActual = actualCost < 0 || Number.isNaN(actualCost) ? 0
      : actualCost === Infinity ? (this._budget.sessionBudget ?? 1e15)
      : actualCost;
    const reserved = reservation.amount;
    this._reservations.delete(requestId);
    this._totalReserved = Math.max(0, this._totalReserved - reserved);

    // Record actual cost
    const costEvent: CostEvent = {
      ...event,
      requestId,
      estimatedCost: reserved,
      actualCost: safeActual,
      timestamp: Date.now(),
    };
    this._events.push(costEvent);
    if (this._events.length > MAX_COST_EVENTS * 2) {
      this._events = this._events.slice(-MAX_COST_EVENTS);
    }
    this._totalActual += safeActual;

    // Update provider tracking
    if (!this._byProvider[event.provider]) {
      this._byProvider[event.provider] = { estimated: 0, actual: 0, requests: 0 };
    }
    this._byProvider[event.provider].estimated += reserved;
    this._byProvider[event.provider].actual += safeActual;
    this._byProvider[event.provider].requests++;

    // Update phase tracking
    this._byPhase[event.phase] = (this._byPhase[event.phase] ?? 0) + safeActual;

    // Budget callbacks
    this._checkBudgetCallbacks();
  }

  /**
   * Release a reservation without recording actual cost.
   * Use when execution fails before provider call.
   * Decrements both `_totalReserved` and `_totalEstimated` so the public
   * `CostReport.totalEstimated` reflects in-flight estimate only.
   */
  release(requestId: string): void {
    const reservation = this._reservations.get(requestId);
    if (!reservation) return;

    this._totalReserved = Math.max(0, this._totalReserved - reservation.amount);
    this._totalEstimated = Math.max(0, this._totalEstimated - reservation.amount);
    this._reservations.delete(requestId);
  }

  /**
   * Legacy: record a cost event without reservation (backward compatible).
   *
   * @deprecated Prefer `reserve()` + `settle()` / `release()`. `record()` does
   * NOT pair with `reserve()` and can double-count costs if used in
   * combination. Kept for backward compatibility with pre-v0.9.0 callers.
   */
  record(event: CostEvent): void {
    this._events.push({ ...event });
    if (this._events.length > MAX_COST_EVENTS * 2) {
      this._events = this._events.slice(-MAX_COST_EVENTS);
    }
    this._totalEstimated += event.estimatedCost;
    this._totalActual += event.actualCost;

    if (!this._byProvider[event.provider]) {
      this._byProvider[event.provider] = { estimated: 0, actual: 0, requests: 0 };
    }
    this._byProvider[event.provider].estimated += event.estimatedCost;
    this._byProvider[event.provider].actual += event.actualCost;
    this._byProvider[event.provider].requests++;

    this._byPhase[event.phase] = (this._byPhase[event.phase] ?? 0) + event.actualCost;

    this._checkBudgetCallbacks();
  }

  /**
   * Whether a configured budget requires every model to have a price entry.
   * Unpriced models estimate to $0, so without this a budget silently allows
   * unlimited spend.
   */
  requiresPricedModels(): boolean {
    return (
      this._budget.allowUnpricedModels !== true &&
      (this._budget.sessionBudget != null || this._budget.perRequestBudget != null)
    );
  }

  /**
   * Get the current cost report.
   */
  report(): CostReport {
    const committed = this._totalActual + this._totalReserved;
    const remaining = this._budget.sessionBudget != null
      ? Math.max(0, this._budget.sessionBudget - committed)
      : null;

    return {
      totalEstimated: this._totalEstimated,
      totalActual: this._totalActual,
      totalReserved: this._totalReserved,
      committedCost: committed,
      requestCount: this._events.length,
      activeReservations: this._reservations.size,
      byProvider: Object.fromEntries(
        Object.entries(this._byProvider).map(([provider, metrics]) => [provider, { ...metrics }]),
      ),
      byPhase: { ...this._byPhase },
      budgetExceeded: this.isBudgetExhausted(),
      remainingBudget: remaining,
    };
  }

  /**
   * Get all cost events.
   */
  events(): readonly CostEvent[] {
    return this._events.map((event) => ({ ...event }));
  }

  /**
   * Get all active reservations.
   */
  reservations(): readonly Reservation[] {
    return [...this._reservations.values()].map((reservation) => ({ ...reservation }));
  }

  /**
   * Reset all tracking state.
   */
  reset(): void {
    this._events = [];
    this._totalEstimated = 0;
    this._totalActual = 0;
    this._totalReserved = 0;
    this._reservations.clear();
    this._byProvider = Object.create(null);
    this._byPhase = Object.create(null);
    this._budgetWarningFired = false;
    this._budgetExceededFired = false;
  }

  private _checkBudgetCallbacks(): void {
    if (this._budget.sessionBudget != null) {
      const committed = this._totalActual + this._totalReserved;
      const pct = committed / this._budget.sessionBudget;

      // v0.9.3: warning fires BEFORE exceeded when a single settle crosses
      // both thresholds. This way the warning callback's report shows a
      // consistent state (>=80%, <=100%) instead of "warning at 100%+".
      if (pct >= 0.8 && !this._budgetWarningFired) {
        this._budgetWarningFired = true;
        try { this._budget.onBudgetWarning?.(this.report()); } catch { /* notification-only */ }
      }

      if (pct >= 1 && !this._budgetExceededFired) {
        this._budgetExceededFired = true;
        try { this._budget.onBudgetExceeded?.(this.report()); } catch { /* notification-only */ }
      }
    }
  }
}
