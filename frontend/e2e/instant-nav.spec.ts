import { test, expect } from "@playwright/test";
import { instant } from "@next/playwright";
import {
  assertBackendReachable,
  injectTestUserSession,
  testUrl,
} from "./helpers";

// The app shell — sidebar nav — depends on nothing request-specific, so it
// belongs in the prerendered static shell. Under instant(), dynamic data is
// gated; a correctly instant route still commits this marker, a blocking one
// does not.
const SHELL_MARKER = '[data-testid="app-shell-nav"]';

test.describe("instant navigation: the app shell commits immediately", () => {
  test.beforeEach(async ({ context }) => {
    await assertBackendReachable(context);
    await injectTestUserSession(context);
  });

  // Initial load (hard navigation): the served document is the route's
  // prerendered static shell.
  for (const route of [
    "/en",
    "/en/customers",
    "/en/inventory",
    "/en/branches",
    "/en/purchases",
    "/ar/customers",
  ]) {
    test(`initial load of ${route} serves the shell`, async ({ page, baseURL }) => {
      // baseURL goes to instant(), not goto(): the page is still about:blank
      // when the lock is acquired, so the cookie needs an explicit domain.
      await instant(
        page,
        async () => {
          await page.goto(testUrl(route));
          // .first(): during a soft navigation the outgoing and incoming shells
// briefly co-exist in the DOM, which trips strict mode.
await expect(page.locator(SHELL_MARKER).first()).toBeVisible();
        },
        { baseURL },
      );
    });
  }

  // Client-side navigation (soft): the committed shell is the destination's
  // prefetched App Shell. The router warms the prefetch under the lock, so no
  // manual hover or wait.
  test("soft navigation dashboard → customers commits the shell", async ({
    page,
  }) => {
    await page.goto(testUrl("/en"));
    const trigger = page.getByRole("link", { name: "Customers", exact: true });
    await expect(trigger).toBeVisible({ timeout: 20_000 });

    await instant(page, async () => {
      await trigger.click();
      // .first(): during a soft navigation the outgoing and incoming shells
// briefly co-exist in the DOM, which trips strict mode.
await expect(page.locator(SHELL_MARKER).first()).toBeVisible();
    });
  });
});
