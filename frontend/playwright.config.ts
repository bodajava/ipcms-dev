import { defineConfig, devices } from "@playwright/test";

// The rig is documented in instant-nav.rig.md. Two things are load-bearing:
// the server under test is a production build (never `next dev`, which does
// not prefetch), and it runs with EXPOSE_TESTING_API=1 so instant() actually
// engages instead of silently no-opping.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testIgnore: "ux-acceptance.spec.ts",
  fullyParallel: true,
  // Room for the login backoff when a previous run has just used the
  // 10-per-minute window.
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  // No shared storageState: refresh tokens rotate and the server treats a
  // reused one as theft, revoking every session for that user. Two workers
  // restoring the same saved cookie would take each other down. Each suite
  // establishes its own session instead — see write-dialogs.spec.ts.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // BACKEND_ORIGIN is what the same-origin proxy forwards to. Without it
    // the rewrite falls back to localhost:4000, which is where the API runs
    // locally and in CI, so this is belt-and-braces rather than required.
    command: `EXPOSE_TESTING_API=1 BACKEND_ORIGIN=${process.env.BACKEND_ORIGIN ?? "http://localhost:4000"} pnpm start --port ${PORT}`,
    url: `${baseURL}/en/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
