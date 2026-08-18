import { expect, type Page, type BrowserContext } from "@playwright/test";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export const TEST_USER = {
  email: "admin@psases.dev",
  password: "ChangeMe123!",
};

// Establishes the session WITHOUT navigating `page`. A login helper that
// drives the UI would complete its navigation before instant() acquires the
// lock, so the measured navigation would run unmeasured — see the skill's
// "Initial load (hard navigation)" note.
//
// This app keeps the access token in memory and the refresh token in an
// httpOnly cookie, so injecting that one cookie is enough: on load,
// AuthProvider exchanges it for an access token.
export async function injectTestUserSession(context: BrowserContext) {
  const res = await context.request.post(`${API_URL}/auth/login`, {
    data: TEST_USER,
  });
  expect(
    res.ok(),
    `login failed (${res.status()}) — is the backend up and seeded?`,
  ).toBeTruthy();

  // request.post stores the cookie on the context's jar, shared with the
  // browser. Query without a URL filter: the cookie is scoped to path
  // `/auth`, so filtering by the API root would never match it.
  const cookies = await context.cookies();
  const refresh = cookies.find((c) => c.name === "refresh_token");
  expect(refresh, "no refresh_token cookie returned by /auth/login").toBeTruthy();
}

export function testUrl(path: string) {
  return path.startsWith("/") ? path : `/${path}`;
}

// Guards against the empty-shell failure mode: the marker must actually be
// reachable for the test user before a locked RED means anything.
export async function assertBackendReachable(context: BrowserContext) {
  const res = await context.request.get(`${API_URL}/health`);
  expect(res.ok(), "backend /health is not reachable").toBeTruthy();
  const body = await res.json();
  expect(body.status, "backend reports degraded dependencies").toBe("ok");
}

export async function expectShellVisible(page: Page) {
  await expect(page.getByTestId("app-shell-nav")).toBeVisible();
}
