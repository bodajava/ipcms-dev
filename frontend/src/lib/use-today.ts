"use client";

import { useSyncExternalStore } from "react";

// Nothing to subscribe to: "today" only needs to be read, and a page is not
// left open across a midnight boundary often enough to warrant a timer.
const subscribe = () => () => {};

// Stable within a calendar day, so useSyncExternalStore does not see a new
// snapshot on every render and loop. Reading `new Date()` straight during
// render is both impure and — under Cache Components — bakes the build date
// into the prerendered HTML.
const clientSnapshot = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

// The server has no "today" that is valid for the reader, so it renders
// nothing and the client fills it in.
const serverSnapshot = () => null;

/**
 * Today's date, resolved on the client only.
 *
 * Returns null during SSR/prerender and on the first client render, so
 * callers must handle the empty case — usually by reserving the space so the
 * layout does not shift when the value arrives.
 */
export function useToday(): Date | null {
  const key = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  if (!key) return null;
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}
