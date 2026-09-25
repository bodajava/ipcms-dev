"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, CalendarX, MessageSquareWarning, PackageMinus, Scale, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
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
import { isPortalUser } from "@/lib/navigation";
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

/**
 * The header bell: an unread count, and the latest notifications when
 * opened. The count is pushed over the realtime socket where there is one
 * and polled regardless, more often when there is not.
 */
export function NotificationBell() {
  const t = useTranslations("notifications");
  const { user } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const connected = useRealtimeConnected();
  const text = useNotificationText();
  const relative = useRelativeTime();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  // A customer's portal login has no staff inbox (the API refuses it).
  const staff = !!user && !isPortalUser(user);

  const { data: unread } = useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: getUnreadNotificationCount,
    enabled: staff,
    refetchInterval: connected ? 120_000 : 30_000,
  });
  const { data: list } = useQuery({
    queryKey: ["notifications", "latest"],
    queryFn: () => getNotifications(1, 15),
    enabled: staff && open,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const readOne = useMutation({ mutationFn: markNotificationRead, onSuccess: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: refresh });

  if (!staff) return null;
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
              const Icon =
                n.kind === "PORTAL_COMPLAINT"
                  ? MessageSquareWarning
                  : (n.params?.alertKind && ICONS[n.params.alertKind]) || Bell;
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
