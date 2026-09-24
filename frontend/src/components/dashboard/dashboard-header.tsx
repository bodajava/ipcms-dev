import { CommandPalette } from "@/components/dashboard/command-palette";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/auth/user-menu";
import { MobileNav } from "@/components/dashboard/mobile-nav";
import { NotificationBell } from "@/components/notifications/notification-bell";

export function DashboardHeader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  // Sticky: the title, the search and the theme controls are what you reach
  // for mid-scroll. An opaque background is required, or content shows
  // through as it passes underneath.
  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-2 bg-background px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:gap-4 sm:px-6 sm:pt-6 sm:pb-4">
      <div className="flex min-w-0 items-center gap-2">
        <MobileNav />
        <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold">{title}</h1>
        {subtitle && (
          <p className="truncate text-sm text-muted-foreground">{subtitle}</p>
        )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <div className="hidden sm:block"><CommandPalette /></div>
        <NotificationBell />
        <LocaleSwitcher />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}
