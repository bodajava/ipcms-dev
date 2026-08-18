import { setRequestLocale } from "next-intl/server";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { RecentVisitsTable } from "@/components/dashboard/recent-visits-table";
import { StockAlerts } from "@/components/dashboard/stock-alerts";
import { SidebarNav } from "@/components/dashboard/sidebar-nav";
import { RequireAuth } from "@/components/auth/require-auth";

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <RequireAuth>
      <div className="flex min-h-full">
        <aside className="hidden w-64 shrink-0 border-e bg-card md:block">
          <SidebarNav />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <DashboardHeader />
          <main className="flex flex-1 flex-col gap-6 p-6">
            <KpiCards />
            <RecentVisitsTable />
            <StockAlerts />
          </main>
        </div>
      </div>
    </RequireAuth>
  );
}
