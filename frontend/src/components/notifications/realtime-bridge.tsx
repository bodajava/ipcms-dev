"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";
import type { NotificationRow } from "@/lib/api";
import { connectRealtime, disconnectRealtime } from "@/lib/realtime";
import { useAuth } from "@/components/auth-provider";
import { useNotificationText } from "@/components/notifications/notification-text";

/**
 * Connects the realtime socket while someone is signed in and turns its
 * events into refetches (and a toast for a new notification). Renders
 * nothing.
 */
export function RealtimeBridge() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const text = useNotificationText();
  const userId = user?.id;

  useEffect(() => {
    // The PHP host has no socket server; the bell's polling is the channel.
    if (!userId || process.env.NEXT_PUBLIC_REALTIME_DISABLED === "1") return;
    const socket = connectRealtime();
    const onNotification = (n: Pick<NotificationRow, "kind" | "params">) => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      const message = text(n);
      if (message) toast(message);
    };
    const onStockChanged = () => {
      void queryClient.invalidateQueries({ queryKey: ["stock-alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory", "alerts"] });
    };
    socket.on("notification:new", onNotification);
    socket.on("stock-alerts:changed", onStockChanged);
    return () => {
      socket.off("notification:new", onNotification);
      socket.off("stock-alerts:changed", onStockChanged);
      // Signing out (or in as someone else) drops the socket and its rooms.
      disconnectRealtime();
    };
    // `text` changes identity every render; the locale it closes over is
    // stable for the socket's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, queryClient]);

  return null;
}
