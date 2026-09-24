"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Gauge, KeyRound, LogOut } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ChangePasswordDialog } from "@/components/auth/change-password-dialog";
import { getNotificationPreferences, updateNotificationPreferences } from "@/lib/api";
import { can } from "@/lib/permissions";
import { useAuth } from "@/components/auth-provider";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/i18n/navigation";

export function UserMenu() {
  const t = useTranslations("auth");
  const { user, logout } = useAuth();
  const router = useRouter();
  const tNotifications = useTranslations("notifications");
  const [changingPassword, setChangingPassword] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const queryClient = useQueryClient();
  // Only people who receive stock alerts have a digest to opt into.
  const mayDigest = !!user && can(user, "stockAlerts.notify");
  const { data: prefs } = useQuery({
    queryKey: ["notifications", "preferences"],
    queryFn: getNotificationPreferences,
    enabled: mayDigest && menuOpen,
  });
  const setDigest = useMutation({
    mutationFn: (emailDigest: boolean) => updateNotificationPreferences({ emailDigest }),
    onSuccess: (data) => queryClient.setQueryData(["notifications", "preferences"], data),
  });

  if (!user) return null;

  const initials = user.fullName
    .split(" ")
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <>
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full">
          <Avatar>
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{user.fullName}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {user.email}
          </span>
          <span className="mt-1 text-xs font-normal text-[var(--accent-text)]">
            {t(`roles.${user.role}`)}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {/* Self-service: reachable by everyone, including technicians who
            have no sidebar. */}
        <DropdownMenuItem onSelect={() => router.push("/my-hr")}>
          <CalendarDays className="size-4" />
          {t("myHr")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push("/my-performance")}>
          <Gauge className="size-4" />
          {t("myPerformance")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
          <KeyRound className="size-4" />
          {t("changePassword.trigger")}
        </DropdownMenuItem>
        {mayDigest ? (
          <DropdownMenuCheckboxItem
            checked={prefs?.emailDigest ?? false}
            disabled={!prefs || setDigest.isPending}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(checked) => setDigest.mutate(checked === true)}
          >
            {tNotifications("emailDigest")}
          </DropdownMenuCheckboxItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={async () => {
            await logout();
            router.replace("/login");
          }}
        >
          <LogOut className="size-4" />
          {t("logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {changingPassword && (
      <ChangePasswordDialog onClose={() => setChangingPassword(false)} />
    )}
    </>
  );
}
