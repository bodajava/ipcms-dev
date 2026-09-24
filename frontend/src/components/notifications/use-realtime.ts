"use client";

import { useSyncExternalStore } from "react";
import { isRealtimeConnected, onRealtimeStatus } from "@/lib/realtime";

/** Whether the realtime socket is up, so polling can slow down when it is. */
export function useRealtimeConnected() {
  return useSyncExternalStore(onRealtimeStatus, isRealtimeConnected, () => false);
}
