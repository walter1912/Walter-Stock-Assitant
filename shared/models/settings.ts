import { adminQuery as defaultAdminQuery, throwUserErrors, type AdminQueryFn } from "../utils/admin";

/** Per-vendor override. A missing field falls back to the store default. */
export interface VendorRule {
  leadTimeDays?: number;
  safetyDays?: number;
}

/**
 * Settings the merchant fills in once. Stored as a single app-owned metafield
 * on the app installation, so every staff member sees the same values
 * (browser storage would be per-device).
 */
export interface Settings {
  /** Variants at or below this quantity enter the inbox. */
  threshold: number;
  /** Days between placing an order and receiving it. */
  leadTimeDays: number;
  /** Extra days of stock to keep as a buffer. */
  safetyDays: number;
  /** Show only Product / Days left / Order this many. */
  simpleMode: boolean;
  /** Who to chase about restocks. Shown in the weekly review only. */
  contactEmail: string;
  /** Lead time / buffer overrides keyed by the product's vendor (exact, trimmed). */
  vendorRules: Record<string, VendorRule>;
}

export const DEFAULT_SETTINGS: Settings = {
  threshold: 10,
  leadTimeDays: 7,
  safetyDays: 7,
  simpleMode: false,
  contactEmail: "",
  vendorRules: {},
};

/** Keeps the JSON metafield small even if something writes garbage into it. */
const MAX_VENDOR_RULES = 500;
const MAX_VENDOR_LENGTH = 255;

export type LeadTimeSource = "vendor" | "default";

export interface ResolvedLeadTime {
  leadTimeDays: number;
  safetyDays: number;
  source: LeadTimeSource;
}

/** Vendor rule if one is set for this vendor, otherwise the store default. */
export function resolveLeadTime(
  settings: Pick<Settings, "leadTimeDays" | "safetyDays" | "vendorRules">,
  vendor: string | null | undefined,
): ResolvedLeadTime {
  const key = (vendor ?? "").trim();
  const rules = settings.vendorRules ?? {};
  const rule = key && Object.hasOwn(rules, key) ? rules[key] : undefined;
  const hasRule =
    rule !== undefined &&
    (rule.leadTimeDays !== undefined || rule.safetyDays !== undefined);

  return {
    leadTimeDays: rule?.leadTimeDays ?? settings.leadTimeDays,
    safetyDays: rule?.safetyDays ?? settings.safetyDays,
    source: hasRule ? "vendor" : "default",
  };
}

const SETTINGS_QUERY = `#graphql
  query StockTaskSettings {
    currentAppInstallation {
      id
      metafield(namespace: "$app", key: "settings") {
        value
      }
    }
  }`;

const SETTINGS_MUTATION = `#graphql
  mutation SaveStockTaskSettings($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        key
      }
      userErrors {
        field
        message
      }
    }
  }`;

function nonNegative(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Drops blank vendors, invalid numbers and rules with nothing set. */
export function coerceVendorRules(raw: unknown): Record<string, VendorRule> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

  const entries: [string, VendorRule][] = [];
  for (const [rawVendor, rawRule] of Object.entries(raw)) {
    if (entries.length >= MAX_VENDOR_RULES) break;
    const vendor = rawVendor.trim().slice(0, MAX_VENDOR_LENGTH);
    if (!vendor || !rawRule || typeof rawRule !== "object") continue;

    const leadTimeDays = nonNegative((rawRule as VendorRule).leadTimeDays);
    const safetyDays = nonNegative((rawRule as VendorRule).safetyDays);
    if (leadTimeDays === undefined && safetyDays === undefined) continue;

    const rule: VendorRule = {};
    if (leadTimeDays !== undefined) rule.leadTimeDays = leadTimeDays;
    if (safetyDays !== undefined) rule.safetyDays = safetyDays;
    entries.push([vendor, rule]);
  }
  // fromEntries defines own properties, so a vendor named "__proto__" stays data.
  return Object.fromEntries(entries);
}

function coerce(raw: unknown): Settings {
  const parsed = (raw ?? {}) as Partial<Settings>;
  const positive = (value: unknown, fallback: number) =>
    nonNegative(value) ?? fallback;

  return {
    threshold: positive(parsed.threshold, DEFAULT_SETTINGS.threshold),
    leadTimeDays: positive(parsed.leadTimeDays, DEFAULT_SETTINGS.leadTimeDays),
    safetyDays: positive(parsed.safetyDays, DEFAULT_SETTINGS.safetyDays),
    simpleMode: Boolean(parsed.simpleMode),
    contactEmail: typeof parsed.contactEmail === "string" ? parsed.contactEmail : "",
    vendorRules: coerceVendorRules(parsed.vendorRules),
  };
}

export async function fetchSettings(
  adminQuery: AdminQueryFn = defaultAdminQuery,
): Promise<Settings> {
  const data = await adminQuery(SETTINGS_QUERY);
  const raw = data.currentAppInstallation?.metafield?.value;
  if (!raw) return coerce({});

  try {
    return coerce(JSON.parse(raw));
  } catch {
    return coerce({});
  }
}

export async function saveSettings(
  settings: Settings,
  adminQuery: AdminQueryFn = defaultAdminQuery,
): Promise<void> {
  const data = await adminQuery(SETTINGS_QUERY);
  const installationId = data.currentAppInstallation?.id;
  if (!installationId) {
    throw new Error("Could not resolve the app installation");
  }

  const result = await adminQuery(SETTINGS_MUTATION, {
    metafields: [
      {
        ownerId: installationId,
        namespace: "$app",
        key: "settings",
        type: "json",
        value: JSON.stringify(coerce(settings)),
      },
    ],
  });

  throwUserErrors(result.metafieldsSet);
}
