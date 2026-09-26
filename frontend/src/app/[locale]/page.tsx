import { getTranslations, setRequestLocale } from "next-intl/server";
import { DashboardShell } from "@/components/dashboard/shell";
import { HeroBand } from "@/components/dashboard/hero-band";
import { CollectionBar } from "@/components/dashboard/collection-bar";
import { ConsumptionList } from "@/components/dashboard/consumption-list";
import { TechnicianBoard } from "@/components/dashboard/technician-board";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { RecentVisitsTable } from "@/components/dashboard/recent-visits-table";
import { StockAlerts } from "@/components/dashboard/stock-alerts";
import { DashboardAccess } from "@/components/dashboard/dashboard-access";

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("dashboard");

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <DashboardAccess />
      {/* Ordered the way §22 says the day is read: what the company is owed
          and what is happening today, then the detail behind it. */}
      <HeroBand />

      <div className="grid gap-6 lg:grid-cols-3">
        <CollectionBar />
        <ConsumptionList />
        <TechnicianBoard />
      </div>

      {/* Full width: seven columns of visit detail have nowhere to go in a
          third of the page, and were being clipped. */}
      <RecentVisitsTable />

      <KpiCards />
      <StockAlerts />
    </DashboardShell>
  );
}
