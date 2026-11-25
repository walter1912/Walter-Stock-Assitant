import { forecast } from "../shared/utils/forecast";
import type { StockTask } from "../shared/models/stockTasks";
import { DEFAULT_SETTINGS, type Settings } from "../shared/models/settings";

export function makeTask(
  overrides: Partial<StockTask> & { id: string; windowDays?: number },
): StockTask {
  const { id, windowDays, ...rest } = overrides;
  const inventory = rest.inventory ?? 5;
  const unitsSoldInWindow = rest.unitsSoldInWindow ?? 0;
  const price = rest.price ?? 10;
  const leadTimeDays = rest.leadTimeDays ?? 7;
  const safetyDays = rest.safetyDays ?? 7;
  return {
    variantId: `gid://shopify/ProductVariant/${id}`,
    variantTitle: "Default Title",
    productId: `gid://shopify/Product/${id}`,
    productTitle: `Product ${id}`,
    productStatus: "ACTIVE",
    productCreatedAt: null,
    vendor: "",
    leadTimeDays,
    safetyDays,
    leadTimeSource: "default",
    displayTitle: `Product ${id}`,
    sku: `SKU-${id}`,
    price,
    inventory,
    tracked: true,
    unitsSoldInWindow,
    status: "new",
    note: "",
    reviewedAt: null,
    owner: "",
    forecast: forecast({ inventory, unitsSoldInWindow, windowDays, leadTimeDays, safetyDays, price }),
    ...rest,
  };
}

/** Covers the cases reviewers hit: out of stock, no sales, selling, untracked, gift card, new products. */
export const TASKS: StockTask[] = [
  makeTask({ id: "1", displayTitle: "Gift Card - $25", inventory: 0 }),
  makeTask({ id: "2", displayTitle: "The Inventory Not Tracked Snowboard", tracked: false, inventory: 0 }),
  makeTask({ id: "3", displayTitle: "Selling Snowboard", inventory: 4, unitsSoldInWindow: 60, owner: "Mai", note: "Call supplier", vendor: "Snow Co", leadTimeDays: 14, leadTimeSource: "vendor" }),
  makeTask({ id: "4", displayTitle: "Slow Wax", inventory: 10, unitsSoldInWindow: 3, status: "ordered", reviewedAt: new Date().toISOString(), vendor: "Wax Inc" }),
  makeTask({ id: "5", displayTitle: "New Beanie", inventory: 6, windowDays: 2 }),
  makeTask({ id: "6", displayTitle: "New Gloves", inventory: 8, unitsSoldInWindow: 6, windowDays: 3 }),
];

export function appData(settings: Partial<Settings> = {}, tasks = TASKS) {
  return {
    apiKey: "test",
    settings: { ...DEFAULT_SETTINGS, ...settings },
    inbox: { tasks, truncatedVariants: false, truncatedOrders: false },
  };
}
