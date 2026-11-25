/**
 * Stockout forecasting, in plain arithmetic.
 *
 * Everything here is pure so the inbox can recompute on every render without
 * a backend. The vocabulary stays deliberately simple: units per day, days
 * left, and how many units to order.
 */

export const VELOCITY_WINDOW_DAYS = 30;

/** Products younger than this get a "New" badge and a softer estimate label. */
export const NEW_PRODUCT_DAYS = 7;

/** Ordered from most to least urgent. */
export type RiskLevel = "critical" | "high" | "medium" | "low" | "none";

export interface ForecastInput {
  /** Available units across all locations. */
  inventory: number;
  /** Units sold over the last `windowDays` days. */
  unitsSoldInWindow: number;
  /**
   * Days the sales count covers. Defaults to VELOCITY_WINDOW_DAYS; shorter for
   * products created inside the window, so a new product is not diluted by
   * days it did not exist. Below NEW_PRODUCT_DAYS the forecast is marked new.
   */
  windowDays?: number;
  /** Days between placing an order and receiving it. */
  leadTimeDays: number;
  /** Extra days of stock to keep as a buffer. */
  safetyDays: number;
  /** Unit price, used to rank by revenue exposure. */
  price: number;
}

export interface Forecast {
  /** Average units sold per day. */
  velocity: number;
  /** Days until stock hits zero, or null when the variant has no sales. */
  daysToStockout: number | null;
  risk: RiskLevel;
  /** Suggested units to order now. */
  reorderQty: number;
  /** Days of cover once the suggested order arrives, or null without sales. */
  coverDaysAfterReorder: number | null;
  /** Revenue per day at risk if this variant sells out. */
  dailyRevenueAtRisk: number;
  /** Product is younger than NEW_PRODUCT_DAYS, so the estimate may swing. */
  isNew: boolean;
}

const RISK_ORDER: RiskLevel[] = ["critical", "high", "medium", "low", "none"];

export function riskRank(risk: RiskLevel): number {
  return RISK_ORDER.indexOf(risk);
}

export const RISK_LABELS: Record<RiskLevel, string> = {
  critical: "Under 7 days",
  high: "7-14 days",
  medium: "14-30 days",
  low: "Over 30 days",
  none: "No sales yet",
};

export const NEW_NO_SALES_LABEL = "New, no sales yet";
export const NEW_ESTIMATE_LABEL = "New product, estimate may change";

/** Risk badge text; a new product with no sales reads "New, no sales yet". */
export function riskLabel(f: Pick<Forecast, "risk" | "isNew">): string {
  return f.risk === "none" && f.isNew ? NEW_NO_SALES_LABEL : RISK_LABELS[f.risk];
}

/** Sales window in days for a product created at `createdAt`: clamp(age, 1, 30). */
export function windowDaysFor(createdAt: string | null | undefined, now = new Date()): number {
  const created = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (Number.isNaN(created)) return VELOCITY_WINDOW_DAYS;
  const ageDays = (now.getTime() - created) / 86_400_000;
  return Math.min(VELOCITY_WINDOW_DAYS, Math.max(1, ageDays));
}

/** Polaris badge tones, so the inbox reads as a traffic light. */
export const RISK_TONES = {
  critical: "critical",
  high: "warning",
  medium: "caution",
  low: "success",
  none: "neutral",
} as const;

function classifyRisk(inventory: number, daysToStockout: number | null): RiskLevel {
  if (inventory <= 0) return "critical";
  if (daysToStockout === null) return "none";
  if (daysToStockout < 7) return "critical";
  if (daysToStockout < 14) return "high";
  if (daysToStockout < 30) return "medium";
  return "low";
}

export function forecast({
  inventory,
  unitsSoldInWindow,
  windowDays = VELOCITY_WINDOW_DAYS,
  leadTimeDays,
  safetyDays,
  price,
}: ForecastInput): Forecast {
  const days = Math.min(
    VELOCITY_WINDOW_DAYS,
    Math.max(1, Number.isFinite(windowDays) ? windowDays : VELOCITY_WINDOW_DAYS),
  );
  const velocity = Math.max(0, unitsSoldInWindow) / days;
  const safeInventory = Math.max(0, inventory);

  const daysToStockout = velocity > 0 ? safeInventory / velocity : null;

  // Cover the lead time plus a buffer, minus whatever is already on the shelf.
  const target = velocity * (leadTimeDays + safetyDays);
  const reorderQty = Math.max(0, Math.ceil(target - safeInventory));

  const coverDaysAfterReorder =
    velocity > 0 ? (safeInventory + reorderQty) / velocity : null;

  return {
    velocity,
    daysToStockout,
    risk: classifyRisk(inventory, daysToStockout),
    reorderQty,
    coverDaysAfterReorder,
    dailyRevenueAtRisk: velocity * Math.max(0, price),
    isNew: days < NEW_PRODUCT_DAYS,
  };
}

/** "Sells about 1.4/day" instead of "velocity: 1.3997". */
export function formatVelocity(velocity: number, isNew = false): string {
  if (velocity <= 0) return isNew ? NEW_NO_SALES_LABEL : "No sales in the last 30 days";
  if (velocity < 0.1) return "Sells less than 0.1/day";
  return `Sells about ${velocity.toFixed(1)}/day`;
}

export function formatDaysLeft(daysToStockout: number | null, isNew = false): string {
  if (daysToStockout === null) return isNew ? NEW_NO_SALES_LABEL : "Not selling";
  if (daysToStockout < 1) return "Out of stock today";
  return `About ${Math.floor(daysToStockout)} days left`;
}

export function formatReorder(f: Forecast): string {
  if (f.reorderQty <= 0) return "No order needed yet";
  if (f.coverDaysAfterReorder === null) return `Order ${f.reorderQty}`;
  return `Order ${f.reorderQty} now to cover about ${Math.floor(
    f.coverDaysAfterReorder,
  )} days`;
}

/** ISO date string for the start of the velocity window. */
export function velocityWindowStart(now = new Date()): string {
  const start = new Date(now.getTime() - VELOCITY_WINDOW_DAYS * 86_400_000);
  return start.toISOString().slice(0, 10);
}
