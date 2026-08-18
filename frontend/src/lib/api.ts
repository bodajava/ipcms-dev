const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
}

export interface SessionResponse {
  accessToken: string;
  user: AuthUser;
}

// The access token lives in memory only — never localStorage, which is
// readable by any injected script. It's lost on reload by design; the
// httpOnly refresh cookie restores the session instead (see restoreSession).
let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.message === "string" ? body.message : res.statusText;
  } catch {
    return res.statusText;
  }
}

// Every authenticated call goes through here. On a 401 it tries a single
// silent refresh and replays the request once — so a merely-expired access
// token never surfaces to the user as an error.
export async function apiFetch(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && retryOn401 && path !== "/auth/refresh") {
    const refreshed = await restoreSession();
    if (refreshed) return apiFetch(path, init, false);
  }

  return res;
}

export async function login(email: string, password: string): Promise<SessionResponse> {
  const res = await apiFetch(
    "/auth/login",
    { method: "POST", body: JSON.stringify({ email, password }) },
    false,
  );
  if (!res.ok) throw new ApiError(await parseError(res), res.status);

  const session: SessionResponse = await res.json();
  setAccessToken(session.accessToken);
  return session;
}

// Concurrent callers must share one refresh. The server rotates the refresh
// token and treats a second use of an already-rotated token as theft,
// revoking every session — so two parallel refreshes (React StrictMode's
// double-invoked effects, or several requests 401-ing at once) would log the
// user out. This promise collapses them into a single round trip.
let inFlightRefresh: Promise<SessionResponse | null> | null = null;

// Exchanges the httpOnly refresh cookie for a fresh access token. Returns
// null when there's no valid session — that's the normal "not logged in"
// path, not an error.
export function restoreSession(): Promise<SessionResponse | null> {
  inFlightRefresh ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const session: SessionResponse = await res.json();
      setAccessToken(session.accessToken);
      return session;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function logout(): Promise<void> {
  await apiFetch("/auth/logout", { method: "POST" }, false);
  setAccessToken(null);
}

export interface EchoRequestPayload {
  fullName: string;
  phone: string;
  city: string;
  notes?: string;
}

export interface EchoResponse {
  received: EchoRequestPayload;
  receivedAt: string;
}

export async function postInspectionRequestEcho(
  payload: EchoRequestPayload,
): Promise<EchoResponse> {
  const res = await apiFetch("/health/echo", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new ApiError(await parseError(res), res.status);
  return res.json();
}
