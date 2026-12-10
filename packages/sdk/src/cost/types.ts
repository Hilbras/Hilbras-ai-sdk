/**
 * @hilbras/sdk — Cost Optimization Types
 */

/** A single cost event in the execution lifecycle */
export interface CostEvent {
  /** Unique request ID */
  requestId: string;
  /** Provider name */
  provider: string;
  /** Model ID */
  model: string;
  /** Phase: "estimate" | "execute" | "retry" | "fallback" | "repair" */
  phase: string;
  /** Estimated cost in USD */
  estimatedCost: number;
  /** Actual cost in USD (0 if estimated) */
  actualCost: number;
  /** Input tokens */
  inputTokens?: number;
  /** Output tokens */
  outputTokens?: number;
  /** Timestamp */
  timestamp: number;
}

/** Aggregated cost report for a budget period */
export interface CostReport {
  /** Total estimated cost across all requests */
  totalEstimated: number;
  /** Total actual cost across all requests */
  totalActual: number;
  /** Total currently reserved (pending execution) */
  totalReserved: number;
  /** Committed cost = totalActual + totalReserved */
  committedCost: number;
  /** Number of requests tracked */
  requestCount: number;
  /** Number of active reservations */
  activeReservations: number;
  /** Cost by provider */
  byProvider: Record<string, { estimated: number; actual: number; requests: number }>;
  /** Cost by phase */
  byPhase: Record<string, number>;
  /** Whether budget was exceeded */
  budgetExceeded: boolean;
  /** Remaining budget (null = no budget set) */
  remainingBudget: number | null;
}

/** Budget configuration */
export interface BudgetConfig {
  /** Maximum total cost for the session (null = unlimited) */
  sessionBudget?: number;
  /** Maximum cost per individual request (null = unlimited) */
  perRequestBudget?: number;
  /**
   * Output tokens assumed when pre-flight estimating a request's cost.
   *
   * The real output length is unknown before execution, so reserving input
   * cost alone systematically undercounts output-heavy models. Defaults to
   * 256 tokens for unary/structured requests in v4; streaming responses
   * settle against actual usage when the provider reports it.
   */
  estimatedOutputTokens?: number;
  /** Callback when budget threshold is reached */
  onBudgetWarning?: (report: CostReport) => void;
  /** Callback when budget is exceeded */
  onBudgetExceeded?: (report: CostReport) => void;
  /**
   * Allow requests for models that have no pricing entry while a budget is
   * configured.
   *
   * Unpriced models estimate to $0, so a budget cannot bound their spend.
   * Defaults to `false` (fail closed) when `sessionBudget` or
   * `perRequestBudget` is set; set to `true` to accept unaccounted spend
   * (for local or custom endpoints).
   */
  allowUnpricedModels?: boolean;
}
