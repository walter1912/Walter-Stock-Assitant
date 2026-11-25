import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction } from "react-router";
import { useFetcher, useRouteLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import {
  coerceVendorRules,
  saveSettings,
  type Settings,
  type VendorRule,
} from "../../shared/models/settings";
import { vendorsOf } from "../../shared/models/stockTasks";
import { authenticatedQuery, type AppData } from "../inbox.server";

function parseVendorRules(raw: FormDataEntryValue | null) {
  try {
    return coerceVendorRules(JSON.parse(String(raw ?? "{}")));
  } catch {
    return {};
  }
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { query } = await authenticatedQuery(request);
  const form = await request.formData();

  await saveSettings(
    {
      threshold: Number(form.get("threshold")),
      leadTimeDays: Number(form.get("leadTimeDays")),
      safetyDays: Number(form.get("safetyDays")),
      contactEmail: String(form.get("contactEmail") ?? ""),
      simpleMode: form.get("simpleMode") === "true",
      vendorRules: parseVendorRules(form.get("vendorRules")),
    },
    query,
  );

  return { ok: true };
};

type RuleField = keyof VendorRule;

export default function SettingsPage() {
  const { settings, inbox } = useRouteLoaderData("routes/app") as AppData;
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [draft, setDraft] = useState<Settings>(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Settings saved");
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const setField = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const number = (raw: string, fallback: number) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };

  // Vendors in the inbox first, then vendors that only have a saved rule.
  const inboxVendors = useMemo(() => vendorsOf(inbox.tasks), [inbox.tasks]);
  const vendorRows = useMemo(() => {
    const inInbox = new Set(inboxVendors);
    const ruleOnly = Object.keys(draft.vendorRules)
      .filter((vendor) => !inInbox.has(vendor))
      .sort((a, b) => a.localeCompare(b));
    return [
      ...inboxVendors.map((vendor) => ({ vendor, inInbox: true })),
      ...ruleOnly.map((vendor) => ({ vendor, inInbox: false })),
    ];
  }, [inboxVendors, draft.vendorRules]);

  /** Blank = use the store default; anything invalid keeps the last value. */
  const setRule = (vendor: string, field: RuleField, raw: string) => {
    const trimmed = raw.trim();
    const parsed = Number(trimmed);
    if (trimmed !== "" && !(Number.isFinite(parsed) && parsed >= 0)) return;
    const value = trimmed === "" ? undefined : parsed;
    setDraft((prev) => ({
      ...prev,
      vendorRules: {
        ...prev.vendorRules,
        [vendor]: { ...prev.vendorRules[vendor], [field]: value },
      },
    }));
  };

  // Removing a row is not a field edit, so tell the save bar the form changed.
  const formRef = useRef<HTMLFormElement>(null);
  const [removals, setRemovals] = useState(0);
  useEffect(() => {
    if (removals === 0) return;
    formRef.current?.dispatchEvent(new Event("change", { bubbles: true }));
  }, [removals]);

  const removeRule = (vendor: string) => {
    setDraft((prev) => ({
      ...prev,
      vendorRules: Object.fromEntries(
        Object.entries(prev.vendorRules).filter(([name]) => name !== vendor),
      ),
    }));
    setRemovals((n) => n + 1);
  };

  const ruleValue = (vendor: string, field: RuleField) => {
    const value = draft.vendorRules[vendor]?.[field];
    return value === undefined ? "" : String(value);
  };

  return (
    <s-page heading="Settings" inlineSize="small">
      <s-link slot="breadcrumb-actions" href="/app">
        stock assistant
      </s-link>

      {/* data-save-bar: App Bridge shows Save / Discard only when a field changes. */}
      <form
        ref={formRef}
        data-save-bar
        onSubmit={(event) => {
          event.preventDefault();
          fetcher.submit(
            {
              threshold: String(draft.threshold),
              leadTimeDays: String(draft.leadTimeDays),
              safetyDays: String(draft.safetyDays),
              contactEmail: draft.contactEmail,
              simpleMode: String(draft.simpleMode),
              vendorRules: JSON.stringify(draft.vendorRules),
            },
            { method: "POST" },
          );
        }}
        onReset={() => setDraft(settings)}
      >
        <s-stack direction="block" gap="base">
          <s-section heading="What counts as low stock">
            <s-stack direction="block" gap="base">
              <s-number-field
                label="Low stock threshold"
                name="threshold"
                labelAccessibilityVisibility="visible"
                min={0}
                value={String(draft.threshold)}
                details="Active products only. Variants at or below this many units show up in your inbox."
                onInput={(event) =>
                  setField(
                    "threshold",
                    number(event.currentTarget.value, draft.threshold),
                  )
                }
              />
              <s-number-field
                label="Supplier lead time (days)"
                name="leadTimeDays"
                labelAccessibilityVisibility="visible"
                min={0}
                value={String(draft.leadTimeDays)}
                details="How long a restock usually takes to arrive. Used for vendors without their own lead time."
                onInput={(event) =>
                  setField(
                    "leadTimeDays",
                    number(event.currentTarget.value, draft.leadTimeDays),
                  )
                }
              />
              <s-number-field
                label="Buffer stock (days)"
                name="safetyDays"
                labelAccessibilityVisibility="visible"
                min={0}
                value={String(draft.safetyDays)}
                details="Extra days of stock to hold so a late delivery doesn't sell you out."
                onInput={(event) =>
                  setField(
                    "safetyDays",
                    number(event.currentTarget.value, draft.safetyDays),
                  )
                }
              />
              <s-email-field
                label="Who to chase about restocks"
                name="contactEmail"
                labelAccessibilityVisibility="visible"
                placeholder="you@example.com"
                value={draft.contactEmail}
                details="Shown in the weekly review. The app does not send email."
                onInput={(event) =>
                  setField("contactEmail", event.currentTarget.value)
                }
              />
              <s-switch
                label="Simple mode"
                name="simpleMode"
                checked={draft.simpleMode}
                details="Show only the product, days left, and how many to order."
                onChange={(event) =>
                  setField("simpleMode", event.currentTarget.checked)
                }
              />
            </s-stack>
          </s-section>

          <s-section heading="Lead time by vendor">
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Set a different lead time or buffer for a vendor. Leave a field
                blank to use the store default ({draft.leadTimeDays} +{" "}
                {draft.safetyDays} days). The vendor comes from the
                product&apos;s Vendor field in Shopify.
              </s-paragraph>
              {vendorRows.length === 0 ? (
                <s-text color="subdued">
                  No product in your inbox has a vendor yet.
                </s-text>
              ) : (
                <s-table>
                  <s-table-header-row>
                    <s-table-header listSlot="primary">Vendor</s-table-header>
                    <s-table-header>Lead time (days)</s-table-header>
                    <s-table-header>Buffer (days)</s-table-header>
                    <s-table-header>Action</s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {vendorRows.map(({ vendor, inInbox }) => (
                      <s-table-row key={vendor}>
                        <s-table-cell>
                          <s-stack direction="block">
                            <s-text>{vendor}</s-text>
                            {!inInbox && (
                              <s-text color="subdued">
                                Not in your inbox right now
                              </s-text>
                            )}
                          </s-stack>
                        </s-table-cell>
                        <s-table-cell>
                          <s-number-field
                            label={`Lead time for ${vendor}`}
                            labelAccessibilityVisibility="exclusive"
                            name={`vendorLeadTimeDays:${vendor}`}
                            min={0}
                            placeholder={String(draft.leadTimeDays)}
                            value={ruleValue(vendor, "leadTimeDays")}
                            onInput={(event) =>
                              setRule(
                                vendor,
                                "leadTimeDays",
                                event.currentTarget.value,
                              )
                            }
                          />
                        </s-table-cell>
                        <s-table-cell>
                          <s-number-field
                            label={`Buffer for ${vendor}`}
                            labelAccessibilityVisibility="exclusive"
                            name={`vendorSafetyDays:${vendor}`}
                            min={0}
                            placeholder={String(draft.safetyDays)}
                            value={ruleValue(vendor, "safetyDays")}
                            onInput={(event) =>
                              setRule(
                                vendor,
                                "safetyDays",
                                event.currentTarget.value,
                              )
                            }
                          />
                        </s-table-cell>
                        <s-table-cell>
                          {inInbox ? (
                            <s-text color="subdued">-</s-text>
                          ) : (
                            <s-button
                              variant="tertiary"
                              tone="critical"
                              accessibilityLabel={`Remove rule for ${vendor}`}
                              onClick={() => removeRule(vendor)}
                            >
                              Remove
                            </s-button>
                          )}
                        </s-table-cell>
                      </s-table-row>
                    ))}
                  </s-table-body>
                </s-table>
              )}
            </s-stack>
          </s-section>
        </s-stack>
      </form>

      <s-section heading="How the suggestion is worked out">
        <s-stack direction="block" gap="small-200">
          <s-paragraph>
            Sales per day comes from the units sold in the last 30 days, divided
            by 30. Products created less than 30 days ago are divided by the
            days since they were created instead.
          </s-paragraph>
          <s-paragraph>
            Days left is your stock on hand divided by sales per day.
          </s-paragraph>
          <s-paragraph>
            The suggested order covers the lead time plus the buffer, minus what
            you already have: sales per day x ({draft.leadTimeDays} +{" "}
            {draft.safetyDays}) - stock on hand. Vendors with their own lead
            time or buffer use those numbers instead.
          </s-paragraph>
          <s-text color="subdued">
            Saving recalculates your inbox.
          </s-text>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
