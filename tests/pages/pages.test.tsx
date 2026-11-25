// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import TaskPage from "../../app/routes/app.task.$id";
import InboxPage from "../../app/routes/app._index";
import SettingsPage from "../../app/routes/app.settings";
import WeeklyReviewPage from "../../app/routes/app.weekly-review";
import Privacy from "../../app/routes/privacy";
import Help from "../../app/routes/help";
import { render } from "@testing-library/react";
import { appData, TASKS } from "../fixtures";
import { gidToId } from "../../shared/utils/gid";
import { clickEveryButton, expectNoCrash, renderPage, touchEveryField } from "./render";

afterEach(cleanup);

// Shopify pattern: no Save button on the page; App Bridge's save bar appears on change.
function expectSaveBarForm() {
  const form = document.querySelector("form");
  expect(form?.hasAttribute("data-save-bar")).toBe(true);
  expect(document.querySelector('s-button[type="submit"]')).toBeNull();
  expect(form?.querySelector("[required]")).toBeNull();
}

const heading = (tag: string) => document.querySelector(tag)?.getAttribute("heading");

// Fail on React warnings/errors (e.g. uncaught render errors) instead of hiding them.
const consoleError = vi.spyOn(console, "error");
afterEach(() => {
  const calls = consoleError.mock.calls.filter((c) => !String(c[0]).includes("is unrecognized in this browser"));
  consoleError.mockClear();
  expect(calls).toEqual([]);
});

const taskLoader = ({ params }: any) => ({ id: params.id });

describe("Task page: every task in the fixture", () => {
  it.each(TASKS.map((t) => [gidToId(t.variantId), t.displayTitle]))("task %s opens, edits and saves", async (id, title) => {
    await renderPage(TaskPage, `/app/task/${id}`, "task/:id", appData(), taskLoader);
    expect(heading("s-page")).toBe(title);
    expectSaveBarForm();
    expect(await touchEveryField("Mai")).toBeGreaterThanOrEqual(3);
    await clickEveryButton();
    expectNoCrash();
  });

  it.each([
    ["3", "Lead time 14 + 7 buffer days · vendor Snow Co"],
    ["4", "Lead time 7 + 7 buffer days · store default"],
  ])("task %s shows where the lead time came from", async (id, text) => {
    await renderPage(TaskPage, `/app/task/${id}`, "task/:id", appData(), taskLoader);
    screen.getByText(text);
    expectNoCrash();
  });

  it("new product that sells shows the estimate caveat", async () => {
    await renderPage(TaskPage, "/app/task/6", "task/:id", appData(), taskLoader);
    screen.getByText("New product, estimate may change.");
    expect(Array.from(document.querySelectorAll('s-badge[tone="info"]')).map((b) => b.textContent)).toContain("New product");
    expectNoCrash();
  });

  it("new product with no sales says so instead of 'Not selling'", async () => {
    await renderPage(TaskPage, "/app/task/5", "task/:id", appData(), taskLoader);
    expect(screen.getAllByText(/New, no sales yet/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("New product, estimate may change.")).toBeNull();
    expectNoCrash();
  });

  it("unknown id shows 'Task not found' instead of an error", async () => {
    await renderPage(TaskPage, "/app/task/999999", "task/:id", appData(), taskLoader);
    expect(heading("s-banner")).toBe("This task is no longer in your inbox");
    expectNoCrash();
  });
});

describe("Inbox", () => {
  it.each([false, true])("simpleMode=%s: filters and buttons work", async (simpleMode) => {
    await renderPage(InboxPage, "/app", "", appData({ simpleMode }));
    expect(await touchEveryField("snow")).toBeGreaterThanOrEqual(4);
    await clickEveryButton();
    expectNoCrash();
  });

  it("new products show a New badge and 'New, no sales yet'", async () => {
    await renderPage(InboxPage, "/app", "", appData());
    const badges = Array.from(document.querySelectorAll("s-badge")).filter((b) => b.textContent === "New product" && b.getAttribute("tone") === "info");
    expect(badges.length).toBe(2);
    expect(screen.getAllByText("New, no sales yet").length).toBeGreaterThanOrEqual(1);
    expectNoCrash();
  });

  // React 18 does not route `change` on custom elements to onChange, so the
  // narrowing itself is covered by applyFilters unit tests (vendorRules.test.ts).
  it("vendor filter lists inbox vendors", async () => {
    await renderPage(InboxPage, "/app", "", appData());
    const select = Array.from(document.querySelectorAll("s-select")).find((s) => s.getAttribute("label") === "Vendor")!;
    expect(Array.from(select.querySelectorAll("s-option")).map((o) => o.textContent)).toEqual(["Any vendor", "Snow Co", "Wax Inc"]);
    expectNoCrash();
  });

  it("empty store shows the empty state", async () => {
    await renderPage(InboxPage, "/app", "", appData({}, []));
    screen.getByText("Nothing is running low");
    expectNoCrash();
  });
});

describe("Settings", () => {
  it("all fields can be edited", async () => {
    await renderPage(SettingsPage, "/app/settings", "settings");
    expectSaveBarForm();
    // 5 store fields + lead time and buffer for each inbox vendor (Snow Co, Wax Inc).
    expect(await touchEveryField("3")).toBe(5 + 2 * 2);
    await clickEveryButton();
    expectNoCrash();
  });

  const vendorData = () =>
    appData({ vendorRules: { "Snow Co": { leadTimeDays: 14 }, "Old Supplier": { safetyDays: 2 } } });
  const vendorCells = () =>
    Array.from(document.querySelectorAll("s-table-row")).map((row) => row.querySelector("s-text")?.textContent);

  it("lists inbox vendors and saved rules, and only saved-only rules can be removed", async () => {
    await renderPage(SettingsPage, "/app/settings", "settings", vendorData());
    expect(vendorCells()).toEqual(["Snow Co", "Wax Inc", "Old Supplier"]);
    screen.getByText("Not in your inbox right now");
    const lead = document.querySelector<HTMLElement & { value: string }>('s-number-field[name="vendorLeadTimeDays:Snow Co"]');
    expect(lead?.getAttribute("value")).toBe("14");
    expect(lead?.getAttribute("placeholder")).toBe("7");
    const remove = Array.from(document.querySelectorAll("s-button")).filter((b) => b.textContent === "Remove");
    expect(remove.length).toBe(1);
    expect(remove[0].getAttribute("accessibilityLabel") ?? (remove[0] as any).accessibilityLabel).toBe("Remove rule for Old Supplier");
  });

  it("Remove drops the row, fires a form change for the save bar, and Discard brings it back", async () => {
    await renderPage(SettingsPage, "/app/settings", "settings", vendorData());
    const form = document.querySelector("form")!;
    const changed = vi.fn();
    form.addEventListener("change", changed);
    const remove = Array.from(document.querySelectorAll("s-button")).find((b) => b.textContent === "Remove")!;
    await act(async () => remove.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(vendorCells()).toEqual(["Snow Co", "Wax Inc"]);
    expect(changed).toHaveBeenCalled();
    await act(async () => form.dispatchEvent(new Event("reset", { bubbles: true })));
    expect(vendorCells()).toEqual(["Snow Co", "Wax Inc", "Old Supplier"]);
    expectNoCrash();
  });

  it("saving sends vendor rules; blank means store default", async () => {
    let sent: URLSearchParams | null = null;
    const action = async ({ request }: any) => {
      // jsdom's Request.formData() rejects the urlencoded body, so parse the text.
      sent = new URLSearchParams(await request.text());
      return { ok: true };
    };
    await renderPage(SettingsPage, "/app/settings", "settings", vendorData(), undefined, action);
    const set = async (name: string, value: string) => {
      const field = document.querySelector<HTMLElement & { value: string }>(`s-number-field[name="${name}"]`)!;
      await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await set("vendorLeadTimeDays:Wax Inc", "21");
    await set("vendorLeadTimeDays:Snow Co", "");
    await set("vendorSafetyDays:Wax Inc", "-4"); // invalid, ignored
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(JSON.parse(String(sent!.get("vendorRules")))).toEqual({
      "Snow Co": {},
      "Wax Inc": { leadTimeDays: 21 },
      "Old Supplier": { safetyDays: 2 },
    });
    expectNoCrash();
  });

  it("no vendors shows a hint instead of an empty table", async () => {
    await renderPage(SettingsPage, "/app/settings", "settings", appData({}, []));
    screen.getByText("No product in your inbox has a vendor yet.");
    expectNoCrash();
  });
});

describe("Weekly review", () => {
  it.each([[TASKS], [[]]])("renders with %#", async (tasks) => {
    await renderPage(WeeklyReviewPage, "/app/weekly-review", "weekly-review", appData({ contactEmail: "a@b.co" }, tasks));
    expect(heading("s-page")).toBe("Weekly review");
    expectNoCrash();
  });
});

describe("Public pages", () => {
  it("privacy and help render", () => {
    render(<Privacy />);
    screen.getByText("Data the app reads from your store");
    cleanup();
    render(<Help />);
    screen.getByText("Frequently asked questions");
  });
});
