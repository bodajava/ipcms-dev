import { defineConfig, devices } from "@playwright/test";

// The rig is documented in instant-nav.rig.md. Two things are load-bearing:
// the server under test is a production build (never `next dev`, which does
// not prefetch), and it runs with EXPOSE_TESTING_API=1 so instant() actually
// engages instead of silently no-opping.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `EXPOSE_TESTING_API=1 pnpm start --port ${PORT}`,
    url: `${baseURL}/en/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
