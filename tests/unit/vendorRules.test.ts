import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  coerceVendorRules,
  fetchSettings,
  resolveLeadTime,
  saveSettings,
} from "../../shared/models/settings";
import { applyFilters, formatLeadTime, loadInbox, vendorsOf } from "../../shared/models/stockTasks";
import { makeTask, TASKS } from "../fixtures";

const settings = (vendorRules: Record<string, any>) => ({ ...DEFAULT_SETTINGS, leadTimeDays: 7, safetyDays: 3, vendorRules });

describe("resolveLeadTime", () => {
  it("uses the vendor rule when one is set", () => {
    expect(resolveLeadTime(settings({ Acme: { leadTimeDays: 21, safetyDays: 5 } }), "Acme")).toEqual({ leadTimeDays: 21, safetyDays: 5, source: "vendor" });
  });
  it("fills a missing field from the store default", () => {
    expect(resolveLeadTime(settings({ Acme: { leadTimeDays: 21 } }), "Acme")).toEqual({ leadTimeDays: 21, safetyDays: 3, source: "vendor" });
    expect(resolveLeadTime(settings({ Acme: { safetyDays: 0 } }), "Acme")).toEqual({ leadTimeDays: 7, safetyDays: 0, source: "vendor" });
  });
  it.each([["Other"], [""], [null], [undefined], ["__proto__"], ["constructor"], ["toString"]])("vendor %s falls back to the store default", (vendor) => {
    expect(resolveLeadTime(settings({ Acme: { leadTimeDays: 21 } }), vendor as any)).toEqual({ leadTimeDays: 7, safetyDays: 3, source: "default" });
  });
  it("trims the vendor and treats an empty rule as no rule", () => {
    expect(resolveLeadTime(settings({ Acme: { leadTimeDays: 21 } }), "  Acme ").source).toBe("vendor");
    expect(resolveLeadTime(settings({ Acme: {} }), "Acme").source).toBe("default");
  });
});

describe("coerceVendorRules", () => {
  it("keeps valid rules, including zero", () => {
    expect(coerceVendorRules({ " Acme ": { leadTimeDays: "14", safetyDays: 0 } })).toEqual({ Acme: { leadTimeDays: 14, safetyDays: 0 } });
  });
  it("drops blank vendors, bad numbers and empty rules", () => {
    expect(
      coerceVendorRules({
        "": { leadTimeDays: 3 },
        "  ": { leadTimeDays: 3 },
        Neg: { leadTimeDays: -1 },
        Text: { leadTimeDays: "soon" },
        Blank: { leadTimeDays: "", safetyDays: null },
        NotObject: 5,
        Partial: { leadTimeDays: -1, safetyDays: 2 },
      }),
    ).toEqual({ Partial: { safetyDays: 2 } });
  });
  it.each([[null], [[]], ["x"], [42]])("non-object %j becomes {}", (raw) => {
    expect(coerceVendorRules(raw)).toEqual({});
  });
  it("a vendor named __proto__ stays plain data", () => {
    const rules = coerceVendorRules(JSON.parse('{"__proto__": {"leadTimeDays": 9}}'));
    expect(Object.getPrototypeOf(rules)).toBe(Object.prototype);
    expect(resolveLeadTime(settings(rules), "__proto__")).toEqual({ leadTimeDays: 9, safetyDays: 3, source: "vendor" });
  });
});

describe("settings JSON", () => {
  it("reads vendorRules and defaults to {} for old JSON", async () => {
    const read = (value: string) => fetchSettings(async () => ({ currentAppInstallation: { metafield: { value } } }));
    expect((await read('{"threshold":5}')).vendorRules).toEqual({});
    expect((await read('{"vendorRules":{"Acme":{"leadTimeDays":12}}}')).vendorRules).toEqual({ Acme: { leadTimeDays: 12 } });
    expect((await read('{"vendorRules":"nope"}')).vendorRules).toEqual({});
  });
  it("saves cleaned vendorRules in the same metafield", async () => {
    const admin = vi.fn(async (q: string): Promise<any> =>
      q.includes("StockTaskSettings") ? { currentAppInstallation: { id: "gid://shopify/AppInstallation/1" } } : { metafieldsSet: { userErrors: [] } });
    await saveSettings({ ...DEFAULT_SETTINGS, vendorRules: { Acme: { leadTimeDays: 12 }, Empty: {} } }, admin);
    const { metafields } = (admin.mock.calls as any[])[1][1];
    expect(JSON.parse(metafields[0].value).vendorRules).toEqual({ Acme: { leadTimeDays: 12 } });
  });
});

describe("loadInbox with vendor rules", () => {
  it("applies the vendor lead time to the forecast", async () => {
    const variant = (id: string) => ({ id: `gid://shopify/ProductVariant/${id}`, title: "Default Title", sku: id, price: "10", inventoryQuantity: 2, inventoryItem: { tracked: true }, metafields: { nodes: [] } });
    const product = (id: string, vendor: string) => ({ id, title: id, status: "ACTIVE", vendor, createdAt: "2020-01-01T00:00:00Z", variants: { pageInfo: { hasNextPage: false }, nodes: [variant(id)] } });
    const sale = (id: string) => ({ cancelledAt: null, lineItems: { nodes: [{ quantity: 30, variant: { id: `gid://shopify/ProductVariant/${id}` } }] } });
    const admin = vi.fn(async (q: string): Promise<any> =>
      q.includes("RecentOrderQuantities")
        ? { orders: { pageInfo: { hasNextPage: false }, nodes: [sale("a"), sale("b")] } }
        : { products: { pageInfo: { hasNextPage: false }, nodes: [product("a", " Acme "), product("b", "Other")] } });

    const { tasks } = await loadInbox(settings({ Acme: { leadTimeDays: 20 } }), admin);
    const bySku = Object.fromEntries(tasks.map((t) => [t.sku, t]));
    expect(bySku.a).toMatchObject({ vendor: "Acme", leadTimeDays: 20, safetyDays: 3, leadTimeSource: "vendor" });
    expect(bySku.a.forecast.reorderQty).toBe(21); // 1/day * (20 + 3) - 2
    expect(bySku.b).toMatchObject({ vendor: "Other", leadTimeDays: 7, safetyDays: 3, leadTimeSource: "default" });
    expect(bySku.b.forecast.reorderQty).toBe(8); // 1/day * (7 + 3) - 2
  });
});

describe("vendor helpers", () => {
  it("vendorsOf lists unique non-empty vendors, sorted", () => {
    const tasks = [makeTask({ id: "a", vendor: "b" }), makeTask({ id: "b", vendor: "A" }), makeTask({ id: "c", vendor: "b" }), makeTask({ id: "d" })];
    expect(vendorsOf(tasks)).toEqual(["A", "b"]);
  });
  it("applyFilters by vendor", () => {
    expect(applyFilters(TASKS, { vendor: "Snow Co" }).map((t) => t.displayTitle)).toEqual(["Selling Snowboard"]);
    expect(applyFilters(TASKS, { vendor: "" }).length).toBe(TASKS.length);
  });
  it("formatLeadTime names the source", () => {
    expect(formatLeadTime({ leadTimeDays: 14, safetyDays: 7, leadTimeSource: "vendor", vendor: "Snow Co" })).toBe("Lead time 14 + 7 buffer days · vendor Snow Co");
    expect(formatLeadTime({ leadTimeDays: 7, safetyDays: 7, leadTimeSource: "default", vendor: "Wax Inc" })).toBe("Lead time 7 + 7 buffer days · store default");
  });
});
