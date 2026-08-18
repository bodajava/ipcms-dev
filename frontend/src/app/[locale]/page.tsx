import { getTranslations, setRequestLocale } from "next-intl/server";
import { DashboardShell } from "@/components/dashboard/shell";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import { RecentVisitsTable } from "@/components/dashboard/recent-visits-table";
import { StockAlerts } from "@/components/dashboard/stock-alerts";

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
      <KpiCards />
      <RecentVisitsTable />
      <StockAlerts />
    </DashboardShell>
  );
}
