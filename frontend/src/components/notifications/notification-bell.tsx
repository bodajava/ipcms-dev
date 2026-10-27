"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, CalendarX, PackageMinus, Scale, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationRow,
  type StockAlertKind,
} from "@/lib/api";
import { useRouter } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { syncPushSubscription } from "@/lib/push";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNotificationText, useRelativeTime } from "@/components/notifications/notification-text";
import { useRealtimeConnected } from "@/components/notifications/use-realtime";

const ICONS: Record<StockAlertKind, typeof Bell> = {
  LOW_STOCK: PackageMinus,
  WAREHOUSE_LOW_STOCK: PackageMinus,
  EXPIRING: CalendarX,
  EXPIRED: CalendarX,
  NEGATIVE_STOCK: TriangleAlert,
  LEDGER_DRIFT: Scale,
};

/** A system notification through the service worker (works on an installed phone app), else the plain API. */
async function showSystemNotification(title: string, body: string, url?: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const options: NotificationOptions = {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: "ipcms-notification",
    data: { url: url ?? "/" },
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, options));
  } catch {
    // fall through to the page-level API
  }
  new Notification(title, options);
}

/**
 * The header bell: an unread count, and the latest notifications when
 * opened. The count is pushed over the realtime socket where there is one
 * and polled regardless, more often when there is not.
 */
export function NotificationBell() {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const { user } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const connected = useRealtimeConnected();
  const text = useNotificationText();
  const relative = useRelativeTime();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  // Re-read after the user answers the browser's permission prompt.
  const [permissionTick, setPermissionTick] = useState(0);
  const permission = useMemo(
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [permissionTick],
  );

  // Keep this device subscribed to Web Push while notifications are allowed (also after a locale or key change).
  const signedIn = !!user;
  useEffect(() => {
    if (signedIn && permission === "granted") void syncPushSubscription(locale);
  }, [signedIn, permission, locale]);

  const { data: unread } = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: getUnreadNotificationCount,
    enabled: !!user,
    refetchInterval: connected ? 120_000 : 30_000,
  });
  const { data: list } = useQuery({
    queryKey: ["notifications", "latest"],
    queryFn: () => getNotifications(1, 15),
    enabled: !!user && open,
  });

  // Without a realtime socket (the PHP host) a new notification is only noticed by the poll above.
  // When the unread count goes up, say so: a toast in the app, and a system notification when the
  // tab is in the background and the user allowed them.
  const lastCount = useRef<number | null>(null);
  const unreadCount = unread?.count;
  useEffect(() => {
    if (unreadCount === undefined) return;
    const previous = lastCount.current;
    lastCount.current = unreadCount;
    if (previous === null || unreadCount <= previous) return;
    void queryClient
      .fetchQuery({ queryKey: ["notifications", "latest"], queryFn: () => getNotifications(1, 15), staleTime: 0 })
      .then((page) => {
        const fresh = page.items.filter((n) => !n.readAt).slice(0, unreadCount - previous);
        for (const n of fresh) {
          const message = text(n);
          if (!message) continue;
          if (document.visibilityState === "visible") {
            toast(message, { action: n.href ? { label: t("open"), onClick: () => router.push(n.href!) } : undefined });
          } else {
            void showSystemNotification(t("bell"), message, n.href ?? undefined);
          }
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unreadCount]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const readOne = useMutation({ mutationFn: markNotificationRead, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: refresh });

  if (!user) return null;
  const count = unread?.count ?? 0;

  const openItem = (n: NotificationRow) => {
    if (!n.readAt) readOne.mutate(n.id);
    if (n.href) router.push(n.href);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setNow(Date.now());
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative rounded-full"
          aria-label={`${t("bell")}${count ? ` (${count})` : ""}`}
        >
          {count ? <BellRing className="size-5" /> : <Bell className="size-5" />}
          {count ? (
            <span className="absolute -end-0.5 -top-0.5 flex min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-5 font-semibold text-white tabular-nums">
              {count > 99 ? "99+" : count}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <DropdownMenuLabel className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="text-sm font-semibold">{t("title")}</span>
          <span className="text-xs font-normal text-muted-foreground">{t("unread", { count })}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="my-0" />
        <div className="max-h-96 overflow-y-auto">
          {list?.items.length ? (
            list.items.map((n) => {
              const Icon = (n.params?.alertKind && ICONS[n.params.alertKind]) || Bell;
              return (
                <DropdownMenuItem
                  key={n.id}
                  onSelect={() => openItem(n)}
                  className={`flex items-start gap-3 rounded-none px-3 py-2.5 ${n.readAt ? "opacity-70" : ""}`}
                >
                  <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span className="grid min-w-0 gap-0.5">
                    <span className={`text-sm leading-snug whitespace-normal ${n.readAt ? "" : "font-medium"}`}>
                      {text(n)}
                    </span>
                    <span className="text-xs text-muted-foreground">{relative(n.createdAt, now)}</span>
                  </span>
                  {!n.readAt ? (
                    <span className="ms-auto mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-hidden />
                  ) : null}
                </DropdownMenuItem>
              );
            })
          ) : (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
          )}
        </div>
        {permission === "default" ? (
          <>
            <DropdownMenuSeparator className="my-0" />
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-xs text-muted-foreground">{t("enableHint")}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.preventDefault();
                  void Notification.requestPermission().then((result) => {
                    setPermissionTick((n) => n + 1);
                    if (result === "granted") {
                      void syncPushSubscription(locale).then((ok) => ok && toast.success(t("pushEnabled")));
                    }
                  });
                }}
              >
                {t("enable")}
              </Button>
            </div>
          </>
        ) : null}
        <DropdownMenuSeparator className="my-0" />
        <div className="flex items-center justify-between gap-2 p-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!count || readAll.isPending}
            onClick={() => readAll.mutate()}
          >
            {t("markAllRead")}
          </Button>
          {can(user, "stockAlerts.read") ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setOpen(false);
                router.push("/stock-alerts");
              }}
            >
              {t("viewAll")}
            </Button>
          ) : null}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
