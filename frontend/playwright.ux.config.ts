import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:3100";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "ux-acceptance.spec.ts",
  timeout: 240_000,
  // All projects intentionally use the same seeded admin account. Running
  // them concurrently would make refresh-token rotation invalidate sibling
  // sessions and produce false authentication failures.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report/ux", open: "never" }]],
  use: {
    baseURL,
    trace: "on",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "en-desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "ar-desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "en-mobile",
      use: { ...devices["iPhone 14"], browserName: "chromium" },
    },
    {
      name: "ar-mobile",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 412, height: 915 },
      },
    },
  ],
  webServer: {
    command: "EXPOSE_TESTING_API=1 pnpm exec next start -p 3100",
    url: `${baseURL}/en/login`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
