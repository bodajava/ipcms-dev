import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { injectTestUserSession, assertBackendReachable } from "./helpers";

/**
 * The customer portal, driven as the seeded portal login (seed-demo.ts links
 * `portal@ipcms.dev` to the demo customer whose work has been reviewed).
 *
 * What is pinned: every portal page loads without a single failed API call,
 * a service report opens and downloads as a PDF built by the server, a
 * complaint raised in the portal is accepted, and a staff page sends the
 * customer back to the portal instead of showing them staff screens.
 */
const PORTAL_USER = {
  email: process.env.E2E_PORTAL_EMAIL ?? "portal@ipcms.dev",
  password: process.env.E2E_PORTAL_PASSWORD ?? "ChangeMe123!",
};

// Collects every failed API response the page makes, reads included: a
// portal page that quietly 403s is a portal page that shows nothing.
function recordFailures(page: Page, failures: string[]) {
  page.on("response", (res) => {
    const url = res.url();
    if (!url.includes("/api/backend/") || url.includes("/auth/")) return;
    if (res.status() >= 400) {
      failures.push(`${res.request().method()} ${new URL(url).pathname} → ${res.status()}`);
    }
  });
}

// One login, one context, serially: refresh tokens rotate, and a reused one
// revokes the session (see write-dialogs.spec.ts).
test.describe.configure({ mode: "serial" });

test.describe("customer portal", () => {
  let context: BrowserContext;
  let page: Page;
  const failures: string[] = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    await assertBackendReachable(context);
    await injectTestUserSession(context, PORTAL_USER);
    page = await context.newPage();
    recordFailures(page, failures);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("every portal page loads for the customer", async () => {
    await page.goto("/en/portal");
    await expect(page.getByTestId("app-shell-nav")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Welcome" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Next visit")).toBeVisible({ timeout: 20_000 });

    for (const [link, heading] of [
      ["Visits", "Visits"],
      ["Invoices", "Invoices"],
      ["Complaints", "Complaints"],
      ["Contracts & sites", "Contracts & sites"],
    ] as const) {
      await page.getByTestId("app-shell-nav").getByRole("link", { name: link, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId("auth-content-loading")).toHaveCount(0, { timeout: 20_000 });
    }
    // Let the last page's queries land before judging them.
    await page.waitForTimeout(500);
    expect(failures).toEqual([]);
  });

  test("a released service report opens and downloads as a server-built PDF", async () => {
    await page.goto("/en/portal");
    const view = page.getByRole("button", { name: "View report" }).first();
    await expect(view).toBeVisible({ timeout: 20_000 });
    await view.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/Service report WO-/)).toBeVisible({ timeout: 20_000 });

    const responsePromise = page.waitForResponse(
      (r) => /\/portal\/service-reports\/[^/]+\/pdf/.test(r.url()) && r.request().method() === "GET",
    );
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download PDF" }).click();
    const response = await responsePromise;
    const download = await downloadPromise;
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
    await page.keyboard.press("Escape");
    expect(failures).toEqual([]);
  });

  test("a complaint raised in the portal is accepted", async () => {
    await page.goto("/en/portal/complaints");
    await page.getByRole("button", { name: "New complaint" }).click();
    const dialog = page.getByRole("dialog");
    const subject = `Portal e2e ${Date.now()}`;
    await dialog.getByRole("textbox").nth(0).fill(subject);
    await dialog.getByRole("textbox").nth(1).fill("Droppings found behind the pallets in the dry store.");
    const responsePromise = page.waitForResponse(
      (r) => r.url().endsWith("/portal/complaints") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    const response = await responsePromise;
    expect(response.status(), await response.text()).toBeLessThan(400);
    await expect(page.getByText(subject)).toBeVisible({ timeout: 20_000 });
  });

  test("a staff page sends the customer back to the portal", async () => {
    await page.goto("/en/customers");
    await expect(page).toHaveURL(/\/en\/portal$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Welcome" })).toBeVisible({ timeout: 20_000 });
  });
});
