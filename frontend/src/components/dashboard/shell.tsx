import { AppSplash } from "@/components/app-splash";
import { PageTransition } from "@/components/dashboard/page-transition";
import { RequireAuth } from "@/components/auth/require-auth";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { PageTitleProvider } from "@/components/dashboard/page-title";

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
    <div className="flex min-h-dvh">
      {/* Hides the frame until the session is known, so a signed-out visitor never sees it. */}
      <AppSplash />
      {/* Sits on the page tone rather than on its own white panel, so the
          cards are the only thing that reads as raised. Sticky and exactly
          one viewport tall, with its own scroll. Left in
          the page flow it scrolled away with the content, so on a long list
          the navigation was somewhere above the fold — and the column below
          the last item was dead space the height of the page. */}
      <aside
        data-testid="app-shell-nav"
        className="sticky top-0 hidden h-dvh w-64 shrink-0 overflow-y-auto md:block print:hidden"
      >
        <SidebarNav />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* The frame never prints: a printed quote is the document alone. */}
        <div className="contents print:hidden">
          <DashboardHeader title={title} subtitle={subtitle} />
        </div>
        <main className="flex flex-1 flex-col gap-6 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 print:p-0">
          <PageTitleProvider title={title} subtitle={subtitle}>
            <RequireAuth>
              <PageTransition>{children}</PageTransition>
            </RequireAuth>
          </PageTitleProvider>
        </main>
      </div>
    </div>
  );
}
