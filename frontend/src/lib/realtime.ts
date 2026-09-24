"use client";

import { io, type Socket } from "socket.io-client";
import { getAccessToken, restoreSession } from "@/lib/api";

/**
 * One Socket.IO connection to the API's /realtime namespace, shared by the
 * whole tab. By default it goes through the same-origin /api/backend
 * rewrite (Socket.IO falls back to long-polling where a WebSocket upgrade
 * is not proxied); NEXT_PUBLIC_REALTIME_URL points it straight at the API.
 *
 * Everything it carries is a hint to refetch. Where it cannot connect at
 * all (the serverless API), the notification bell's polling is the channel.
 */
let socket: Socket | null = null;
const listeners = new Set<(connected: boolean) => void>();

function notify(connected: boolean) {
  for (const l of listeners) l(connected);
}

export function connectRealtime(): Socket {
  if (socket) return socket;
  const direct = process.env.NEXT_PUBLIC_REALTIME_URL;
  socket = io(`${direct ?? ""}/realtime`, {
    path: direct ? "/socket.io" : "/api/backend/socket.io",
    addTrailingSlash: false,
    // Read at every (re)connect, so a refreshed access token is used.
    auth: (cb) => cb({ token: getAccessToken() }),
    reconnectionDelay: 2_000,
    reconnectionDelayMax: 60_000,
  });
  let refreshing = false;
  let retries: number[] = [];
  socket.on("connect", () => notify(true));
  socket.on("disconnect", () => notify(false));
  // The server drops a socket whose token has expired; take a fresh one and
  // try again, once at a time.
  socket.on("unauthorized", () => {
    // A few tries a minute at most: a token the server keeps refusing must
    // not turn into a refresh loop. The bell's polling carries on regardless.
    const now = Date.now();
    retries = retries.filter((at) => now - at < 60_000);
    if (refreshing || retries.length >= 3) return;
    retries.push(now);
    refreshing = true;
    void restoreSession()
      .then((session) => {
        if (session) socket?.connect();
      })
      .finally(() => (refreshing = false));
  });
  return socket;
}

export function disconnectRealtime() {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
  notify(false);
}

export function isRealtimeConnected() {
  return socket?.connected ?? false;
}

export function onRealtimeStatus(listener: (connected: boolean) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
