import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { injectTestUserSession, assertBackendReachable } from "./helpers";

/**
 * Every create/update dialog, submitted for real.
 *
 * This exists because the stock adjustment dialog shipped completely dead:
 * it sent a field name the endpoint did not have and omitted a required one,
 * so every submission was rejected. It rendered perfectly, which is all that
 * had been checked. A dialog is only working if something it submits comes
 * back 2xx and lands in the database.
 *
 * Each test therefore watches the network for the write it triggers and
 * fails on a non-2xx, rather than trusting that the dialog closed.
 */

// Fails the test on any 4xx/5xx write, naming the endpoint and the server's
// complaint — a validation mismatch is otherwise invisible from the UI.
function failOnBadWrites(page: Page, errors: string[]) {
  page.on("response", async (res) => {
    const method = res.request().method();
    if (!["POST", "PATCH", "PUT", "DELETE"].includes(method)) return;
    if (res.url().includes("/auth/")) return;
    if (res.status() < 400) return;
    let detail = "";
    try {
      detail = JSON.stringify(await res.json());
    } catch {
      detail = res.statusText();
    }
    errors.push(`${method} ${new URL(res.url()).pathname} → ${res.status()} ${detail}`);
  });
}

async function openApp(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByTestId("app-shell-nav")).toBeVisible();
}

// The shadcn Select is a listbox, not a <select>, so it needs a click and a
// pick rather than selectOption.
async function chooseFromSelect(page: Page, index: number, optionIndex = 0) {
  const triggers = page.getByRole("dialog").getByRole("combobox");
  await triggers.nth(index).click();
  const option = page.getByRole("option").nth(optionIndex);
  await option.waitFor({ state: "visible" });
  await option.click();
}

// One session for the whole file, in one context.
//
// Two constraints force this. Refresh tokens rotate and a reused one is
// treated as theft — every session for that user is revoked — so parallel
// contexts must never share a saved cookie. And /auth/login allows 10 per
// minute per IP, which a login-per-test suite trips as soon as it grows.
// One context, reused serially, satisfies both: a single login, and a single
// lineage of rotations.
test.describe.configure({ mode: "serial" });

test.describe("write dialogs actually submit", () => {
  let errors: string[];
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    await assertBackendReachable(context);
    await injectTestUserSession(context);
    page = await context.newPage();
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test.beforeEach(() => {
    errors = [];
    failOnBadWrites(page, errors);
  });

  test.afterEach(() => {
    expect(errors, `rejected write(s):\n${errors.join("\n")}`).toEqual([]);
  });

  test("stock adjustment records a movement", async () => {
    await openApp(page, "/en/inventory");
    await page.getByRole("button", { name: "Adjust" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Pick the batch with the most in it, rather than whichever happens to be
    // first: an issue larger than the balance is blocked in the browser, so a
    // drained fixture would stop the request ever being made and the test
    // would fail looking like a broken dialog.
    await page.getByRole("dialog").getByRole("combobox").first().click();
    const options = page.getByRole("option");
    const quantities = await options.allInnerTexts();
    const fullest = quantities.reduce(
      (best, text, i) => {
        const qty = Number(text.match(/—\s*([\d.]+)/)?.[1] ?? 0);
        return qty > best.qty ? { qty, i } : best;
      },
      { qty: -1, i: 0 },
    );
    await options.nth(fullest.i).click();

    await chooseFromSelect(page, 1); // movement kind

    await dialog.getByRole("spinbutton").fill("1");
    await dialog.getByRole("textbox").last().fill("e2e stocktake correction");

    const write = page.waitForResponse(
      (r) => r.url().includes("/inventory/adjust") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("receiving stock creates a batch", async () => {
    await openApp(page, "/en/inventory");
    await page.getByRole("button", { name: "Receive stock" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await chooseFromSelect(page, 0); // product
    await chooseFromSelect(page, 1); // warehouse

    // Unique per run so a re-run does not collide with an earlier batch.
    await dialog
      .getByRole("textbox")
      .first()
      .fill(`E2E-${Date.now().toString().slice(-8)}`);
    await dialog.getByRole("spinbutton").first().fill("5");

    const write = page.waitForResponse(
      (r) => r.url().includes("/inventory/receive") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("raising a complaint saves it", async () => {
    await openApp(page, "/en/complaints");
    await page.getByRole("button", { name: "New complaint" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await chooseFromSelect(page, 0); // customer
    await dialog.getByRole("textbox").first().fill("E2E complaint");
    await dialog.getByRole("textbox").last().fill("Raised by the end-to-end suite.");

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/complaints") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("registering an asset saves it", async () => {
    await openApp(page, "/en/assets");
    await page.getByRole("button", { name: "New asset" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    const boxes = dialog.getByRole("textbox");
    await boxes.nth(0).fill(`E2E-${Date.now().toString().slice(-6)}`); // code
    await boxes.nth(1).fill("E2E sprayer");                            // name

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/assets") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("creating a team saves it", async () => {
    await openApp(page, "/en/teams");
    await page.getByRole("button", { name: "New team" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").first().fill(`E2E crew ${Date.now().toString().slice(-5)}`);

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/teams") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("opening a project saves it", async () => {
    await openApp(page, "/en/projects");
    await page.getByRole("button", { name: "New project" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByRole("textbox").first().fill("E2E programme");
    await chooseFromSelect(page, 0); // customer
    await dialog.locator('input[type="date"]').first().fill("2026-11-01");

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/projects") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("reporting a safety incident saves it", async () => {
    await openApp(page, "/en/quality");
    await page.getByRole("button", { name: "Report incident" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Kind and severity default sensibly; only the description is required.
    await dialog
      .getByRole("textbox")
      .last()
      .fill("E2E: cordon tape came loose during the treatment window.");

    const write = page.waitForResponse(
      (r) =>
        r.url().endsWith("/quality/incidents") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("creating a branch saves it", async () => {
    await openApp(page, "/en/branches");
    await page.getByRole("button", { name: "Add branch" }).click();
    const dialog = page.getByRole("dialog");
    const fields = dialog.getByRole("textbox");
    const unique = Date.now().toString().slice(-6);
    await fields.nth(0).fill(`E2E-${unique}`);
    await fields.nth(2).fill(`فرع اختبار ${unique}`);
    await fields.nth(3).fill(`E2E Branch ${unique}`);

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/branches") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("supplier and purchase-order forms create real records", async () => {
    await openApp(page, "/en/purchases");
    await page.getByRole("button", { name: "Suppliers" }).click();
    let dialog = page.getByRole("dialog");
    const unique = Date.now().toString().slice(-6);
    await dialog.getByRole("textbox").nth(0).fill(`SUP-${unique}`);
    await dialog.getByRole("textbox").nth(1).fill(`E2E Supplier ${unique}`);
    const supplierWrite = page.waitForResponse(
      (r) => r.url().endsWith("/procurement/suppliers") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await supplierWrite).status()).toBeLessThan(400);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "New purchase order" }).click();
    dialog = page.getByRole("dialog");
    await chooseFromSelect(page, 0); // supplier
    await chooseFromSelect(page, 1); // receiving warehouse
    await chooseFromSelect(page, 3); // first product; branch at index 2 is optional
    const spinbuttons = dialog.getByRole("spinbutton");
    await spinbuttons.nth(0).fill("2");
    await spinbuttons.nth(1).fill("15.50");

    const orderWrite = page.waitForResponse(
      (r) => r.url().endsWith("/procurement/orders") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await orderWrite).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();

    const submitWrite = page.waitForResponse(
      (r) =>
        r.url().includes("/procurement/orders/") &&
        r.url().endsWith("/submit") &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Submit" }).first().click();
    expect((await submitWrite).status()).toBeLessThan(400);
  });

  test("an official report downloads as a PDF", async () => {
    await openApp(page, "/en/reports/overview");
    const button = page.getByRole("button", { name: "Official PDF" }).first();
    await expect(button).toBeVisible({ timeout: 20_000 });
    const responsePromise = page.waitForResponse(
      (r) => r.url().endsWith("/reports/pdf") && r.request().method() === "POST",
    );
    const downloadPromise = page.waitForEvent("download");
    await button.click();
    const response = await responsePromise;
    const download = await downloadPromise;
    expect(response.status()).toBeLessThan(400);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });

  // The reports center builds its files from its own run of the report,
  // so both formats are checked against the server's response.
  test("a reports-center report exports as CSV and PDF", async () => {
    await openApp(page, "/en/reports/view?report=revenue");
    for (const [label, type, ext] of [
      ["Export CSV", "text/csv", /\.csv$/],
      ["Export PDF", "application/pdf", /\.pdf$/],
    ] as const) {
      const button = page.getByRole("button", { name: label });
      await expect(button).toBeVisible({ timeout: 20_000 });
      const responsePromise = page.waitForResponse(
        (r) => r.url().endsWith("/reports/center/revenue/export") && r.request().method() === "POST",
      );
      const downloadPromise = page.waitForEvent("download");
      await button.click();
      const response = await responsePromise;
      const download = await downloadPromise;
      expect(response.status()).toBeLessThan(400);
      expect(response.headers()["content-type"]).toContain(type);
      expect(download.suggestedFilename()).toMatch(ext);
    }
  });

  // Arabic titles once made every PDF fail with a 500 (a non-ASCII byte in
  // the Content-Disposition header), and only English was ever tested.
  test("an Arabic list exports as a PDF", async () => {
    await openApp(page, "/ar/customers");
    const button = page.getByRole("button", { name: "تصدير PDF" }).first();
    await expect(button).toBeVisible({ timeout: 20_000 });
    const responsePromise = page.waitForResponse(
      (r) => r.url().endsWith("/reports/pdf") && r.request().method() === "POST",
    );
    const downloadPromise = page.waitForEvent("download");
    await button.click();
    const response = await responsePromise;
    const download = await downloadPromise;
    expect(response.status()).toBeLessThan(400);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });

  test("an invoice downloads as its own PDF document", async () => {
    await openApp(page, "/en/invoices");
    const button = page.getByRole("button", { name: "PDF", exact: true }).first();
    await expect(button).toBeVisible({ timeout: 20_000 });
    const responsePromise = page.waitForResponse(
      (r) => /\/invoices\/[^/]+\/pdf/.test(r.url()) && r.request().method() === "GET",
    );
    const downloadPromise = page.waitForEvent("download");
    await button.click();
    const response = await responsePromise;
    const download = await downloadPromise;
    expect(response.status()).toBeLessThan(400);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toMatch(/^INV-.*\.pdf$/);
    // The saved file is a PDF, not a JSON-serialised Buffer.
    const stream = await download.createReadStream();
    const head = await new Promise<string>((resolve, reject) => {
      stream.once("data", (chunk) => resolve(Buffer.from(chunk).subarray(0, 5).toString()));
      stream.once("error", reject);
    });
    stream.destroy();
    expect(head).toBe("%PDF-");
  });

  test("creating an HR department saves it", async () => {
    await openApp(page, "/en/hr/departments");
    await page.getByRole("button", { name: "Add department" }).click();
    const dialog = page.getByRole("dialog");
    const fields = dialog.getByRole("textbox");
    const unique = Date.now().toString().slice(-6);
    await fields.nth(0).fill(`E2E-${unique}`);
    await fields.nth(1).fill(`قسم اختبار ${unique}`);
    await fields.nth(2).fill(`E2E department ${unique}`);

    const write = page.waitForResponse(
      (r) => r.url().endsWith("/hr/departments") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Save" }).click();
    expect((await write).status()).toBeLessThan(400);
    await expect(dialog).toBeHidden();
  });

  test("my own payslip downloads as a PDF", async () => {
    // Self-service has no sidebar, like /my-day.
    await page.goto("/en/my-hr");
    const button = page.getByRole("button", { name: "Official PDF" }).first();
    await expect(button).toBeVisible({ timeout: 20_000 });
    const responsePromise = page.waitForResponse(
      (r) => /\/hr\/me\/payslips\/[^/]+\/pdf/.test(r.url()) && r.request().method() === "GET",
    );
    const downloadPromise = page.waitForEvent("download");
    await button.click();
    const response = await responsePromise;
    const download = await downloadPromise;
    expect(response.status()).toBeLessThan(400);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  });
});
