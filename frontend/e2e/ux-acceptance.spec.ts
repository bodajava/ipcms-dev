import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { assertBackendReachable, injectTestUserSession } from "./helpers";

const ROUTES = [
  "",
  "leads",
  "marketing",
  "customers",
  "sites",
  "inspections",
  "quotes",
  "contracts",
  "calendar",
  "schedule",
  "work-orders",
  "projects",
  "inventory",
  "stock-alerts",
  "assets",
  "teams",
  "staff",
  "hr",
  "complaints",
  "quality",
  "quality/actions",
  "finance",
  "invoices",
  "expenses",
  "branches",
  "purchases",
  "reports",
  "permissions",
] as const;

function routeName(route: string) {
  return route || "dashboard";
}

async function expectNoPageOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(
    dimensions.scrollWidth,
    `page overflowed by ${dimensions.scrollWidth - dimensions.viewportWidth}px`,
  ).toBeLessThanOrEqual(dimensions.viewportWidth);
}

async function expectDialogInViewport(page: Page) {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(-1);
  expect(bounds!.y).toBeGreaterThanOrEqual(-1);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport!.height + 1);
}

async function navigateWithinApp(page: Page, locale: string, route: string, mobile: boolean) {
  const target = `/${locale}${route ? `/${route}` : ""}`;
  if (page.url() === "about:blank") {
    await page.goto(target, { waitUntil: "domcontentloaded" });
    return;
  }
  if (mobile) {
    await page.getByRole("button", { name: /Open navigation menu|فتح قائمة التنقل/ }).click();
    await page.getByRole("dialog").locator(`a[href="${target}"]`).click();
  } else {
    await page
      .getByTestId("app-shell-nav")
      .filter({ visible: true })
      .locator(`a[href="${target}"]`)
      .click();
  }
  await page.waitForURL((url) => url.pathname === target);
}

test("all operational pages pass locale, network and responsive gates", async ({
  context,
  page,
}, testInfo) => {
  const locale = testInfo.project.name.startsWith("ar") ? "ar" : "en";
  const mobile = testInfo.project.name.endsWith("mobile");
  await assertBackendReachable(context);
  await injectTestUserSession(context);

  const consoleFailures: string[] = [];
  const networkFailures: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" || /hydration|missing_message/i.test(text)) {
      consoleFailures.push(`${message.type()}: ${text}`);
    }
  });
  page.on("requestfailed", (request) => {
    networkFailures.push(`${request.method()} ${request.url()} — ${request.failure()?.errorText}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      networkFailures.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });

  for (const route of ROUTES) {
    await navigateWithinApp(page, locale, route, mobile);
    await expect(page.locator("h1").first()).toBeVisible({ timeout: 20_000 });
    // The realtime connection deliberately remains open, so networkidle is
    // not a valid readiness signal. The authenticated content replaces the
    // shell skeleton, then a short frame budget lets route queries paint.
    await expect(page.getByTestId("auth-content-loading")).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(250);

    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.locator("[data-nextjs-dialog], .vite-error-overlay")).toHaveCount(0);
    await expectNoPageOverflow(page);
    await page.screenshot({
      path: path.join(
        process.cwd(),
        "test-results",
        "ux",
        testInfo.project.name,
        `${routeName(route)}.png`,
      ),
      fullPage: false,
    });
  }

  await navigateWithinApp(page, locale, "sites", mobile);
  await page.getByRole("button", { name: /New site|موقع جديد/ }).click();
  await expectDialogInViewport(page);
  await page.keyboard.press("Escape");

  if (mobile) {
    await page.getByRole("button", { name: /Open navigation menu|فتح قائمة التنقل/ }).click();
    await expectDialogInViewport(page);
    const drawerBounds = await page.getByRole("dialog").boundingBox();
    if (locale === "ar") {
      expect(drawerBounds!.x + drawerBounds!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    } else {
      expect(drawerBounds!.x).toBeLessThanOrEqual(1);
    }
    await page.keyboard.press("Escape");
  }

  if (testInfo.project.name === "en-mobile") {
    for (const viewport of [
      { width: 430, height: 932 },
      { width: 768, height: 1024 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await expectNoPageOverflow(page);
      await page.getByRole("button", { name: /New site/ }).click();
      await expectDialogInViewport(page);
      await page.keyboard.press("Escape");
    }
  }

  expect(consoleFailures, consoleFailures.join("\n")).toEqual([]);
  expect(networkFailures, networkFailures.join("\n")).toEqual([]);
});
