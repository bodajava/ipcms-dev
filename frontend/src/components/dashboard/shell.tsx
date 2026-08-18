import { RequireAuth } from "@/components/auth/require-auth";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";

// One shell for every authenticated page: auth gate, sidebar, header. Pages
// supply their own title/subtitle and body so the chrome lives in one place.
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
    <RequireAuth>
      <div className="flex min-h-full">
        <aside className="hidden w-64 shrink-0 border-e bg-card md:block">
          <SidebarNav />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <DashboardHeader title={title} subtitle={subtitle} />
          <main className="flex flex-1 flex-col gap-6 p-6">{children}</main>
        </div>
      </div>
    </RequireAuth>
  );
}
