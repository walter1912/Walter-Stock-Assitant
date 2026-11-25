import { describe, expect, it } from "vitest";
import { forecast, formatDaysLeft, formatReorder, formatVelocity, riskLabel, windowDaysFor } from "../../shared/utils/forecast";
import { gidToId, productAdminUrl, variantGid } from "../../shared/utils/gid";

const base = { leadTimeDays: 7, safetyDays: 7, price: 10 };

describe("forecast", () => {
  it("no sales: no stockout date, risk none, no reorder", () => {
    const f = forecast({ ...base, inventory: 5, unitsSoldInWindow: 0 });
    expect(f.daysToStockout).toBeNull();
    expect(f.risk).toBe("none");
    expect(f.reorderQty).toBe(0);
  });
  it("out of stock is critical even without sales", () => {
    expect(forecast({ ...base, inventory: 0, unitsSoldInWindow: 0 }).risk).toBe("critical");
  });
  it("velocity, days left and reorder follow the documented formula", () => {
    const f = forecast({ ...base, inventory: 10, unitsSoldInWindow: 60 });
    expect(f.velocity).toBe(2);
    expect(f.daysToStockout).toBe(5);
    expect(f.risk).toBe("critical");
    expect(f.reorderQty).toBe(18); // 2 * 14 - 10
  });
  it.each([
    [26, "high"], [50, "medium"], [100, "low"],
  ])("inventory %i at 2/day is %s", (inventory, risk) => {
    expect(forecast({ ...base, inventory, unitsSoldInWindow: 60 }).risk).toBe(risk);
  });
  it("negative inventory never produces negative numbers", () => {
    const f = forecast({ ...base, inventory: -3, unitsSoldInWindow: 30 });
    expect(f.daysToStockout).toBe(0);
    expect(f.reorderQty).toBeGreaterThanOrEqual(0);
  });
});

describe("new products (A2)", () => {
  it("defaults to a 30 day window and is not new", () => {
    const f = forecast({ ...base, inventory: 10, unitsSoldInWindow: 60 });
    expect(f.velocity).toBe(2);
    expect(f.isNew).toBe(false);
  });
  it("divides by the product's age, not 30", () => {
    const f = forecast({ ...base, inventory: 10, unitsSoldInWindow: 10, windowDays: 5 });
    expect(f.velocity).toBe(2);
    expect(f.daysToStockout).toBe(5);
    expect(f.isNew).toBe(true);
  });
  it("is new only under 7 days", () => {
    expect(forecast({ ...base, inventory: 1, unitsSoldInWindow: 1, windowDays: 6.9 }).isNew).toBe(true);
    expect(forecast({ ...base, inventory: 1, unitsSoldInWindow: 1, windowDays: 7 }).isNew).toBe(false);
  });
  it.each([[0, 1], [-5, 1], [0.5, 1], [100, 30], [Number.NaN, 30]])("windowDays %s is clamped to %s", (windowDays, used) => {
    const f = forecast({ ...base, inventory: 10, unitsSoldInWindow: 30, windowDays });
    expect(f.velocity).toBeCloseTo(30 / used);
  });
  it("windowDaysFor clamps the product age to 1..30", () => {
    const now = new Date("2026-11-25T12:00:00Z");
    expect(windowDaysFor("2026-11-22T12:00:00Z", now)).toBe(3);
    expect(windowDaysFor("2026-11-25T06:00:00Z", now)).toBe(1);
    expect(windowDaysFor("2026-12-01T00:00:00Z", now)).toBe(1); // clock skew
    expect(windowDaysFor("2025-01-01T00:00:00Z", now)).toBe(30);
    expect(windowDaysFor(null, now)).toBe(30);
    expect(windowDaysFor("not a date", now)).toBe(30);
  });
  it("labels a new product with no sales", () => {
    const f = forecast({ ...base, inventory: 5, unitsSoldInWindow: 0, windowDays: 2 });
    expect(riskLabel(f)).toBe("New, no sales yet");
    expect(formatVelocity(f.velocity, f.isNew)).toBe("New, no sales yet");
    expect(formatDaysLeft(f.daysToStockout, f.isNew)).toBe("New, no sales yet");
    expect(f.risk).toBe("none");
  });
  it("old products keep the old labels", () => {
    const f = forecast({ ...base, inventory: 5, unitsSoldInWindow: 0 });
    expect(riskLabel(f)).toBe("No sales yet");
  });
});

describe("formatters", () => {
  it("text for no sales", () => {
    expect(formatVelocity(0)).toBe("No sales in the last 30 days");
    expect(formatDaysLeft(null)).toBe("Not selling");
    expect(formatReorder(forecast({ ...base, inventory: 5, unitsSoldInWindow: 0 }))).toBe("No order needed yet");
  });
  it("text when selling", () => {
    expect(formatDaysLeft(5.7)).toBe("About 5 days left");
    expect(formatDaysLeft(0.5)).toBe("Out of stock today");
    expect(formatReorder(forecast({ ...base, inventory: 10, unitsSoldInWindow: 60 }))).toMatch(/^Order 18 now/);
  });
});

describe("gid", () => {
  it("round trips ids", () => {
    expect(gidToId("gid://shopify/ProductVariant/123?x=1")).toBe("123");
    expect(variantGid("123")).toBe("gid://shopify/ProductVariant/123");
    expect(productAdminUrl("gid://shopify/Product/9")).toBe("shopify:admin/products/9");
  });
});
