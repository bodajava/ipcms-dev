import { RequireAuth } from "@/components/auth/require-auth";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";

/**
 * The shell for every authenticated page.
 *
 * Everything outside <main> is static — it reads no request data — so it
 * prerenders and commits on first paint. Only the content region waits on the
 * session, behind RequireAuth. That split is what makes navigation instant:
 * the frame is already on screen while the token exchange is still in flight.
 */
export function DashboardShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-full">
      <aside
        data-testid="app-shell-nav"
        className="hidden w-64 shrink-0 border-e bg-card md:block"
      >
        <SidebarNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader title={title} subtitle={subtitle} />
        <main className="flex flex-1 flex-col gap-6 p-6">
          <RequireAuth>{children}</RequireAuth>
        </main>
      </div>
    </div>
  );
}
