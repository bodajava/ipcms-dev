"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, LayoutDashboard } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getReportCatalogue } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { DashboardShell } from "@/components/dashboard/shell";
import { Card, CardContent } from "@/components/ui/card";
import { REPORT_CATEGORY_ORDER, REPORT_ICONS } from "@/components/reports/center/catalog";

/**
 * The reports center hub (نظام التقارير التفصيلية): every detailed report the
 * signed-in user may run, grouped by department, plus the quick operating
 * overview. The server's catalogue decides what is listed, so a card never
 * leads to a 403.
 */
export default function ReportsCenterPage() {
  const t = useTranslations("reports.center");
  const locale = useLocale();
  const Chevron = locale === "ar" ? ChevronLeft : ChevronRight;
  const { data, isLoading, error } = useQuery({ queryKey: ["reports", "center", "catalogue"], queryFn: getReportCatalogue });

  const groups = REPORT_CATEGORY_ORDER.map((category) => ({
    category,
    reports: (data?.reports ?? []).filter((r) => r.category === category),
  })).filter((g) => g.reports.length > 0);

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <Link href="/reports/overview" className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Card className="transition-colors group-hover:border-primary/40">
          <CardContent className="flex items-center gap-4 py-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <LayoutDashboard className="size-5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{t("overviewTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("overviewDescription")}</p>
            </div>
            <Chevron className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </CardContent>
        </Card>
      </Link>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : error ? (
        <p className="text-sm text-destructive">{t("noReports")}</p>
      ) : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noReports")}</p>
      ) : (
        groups.map((group) => (
          <section key={group.category} className="grid gap-3" aria-labelledby={`cat-${group.category}`}>
            <h2 id={`cat-${group.category}`} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t(`categories.${group.category}`)}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {group.reports.map((report) => {
                const Icon = REPORT_ICONS[report.key] ?? LayoutDashboard;
                return (
                  <Link
                    key={report.key}
                    href={`/reports/view?report=${report.key}`}
                    className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Card className="h-full transition-colors group-hover:border-primary/40">
                      <CardContent className="flex h-full gap-3 py-4">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
                          <Icon className="size-4" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <p className="font-medium">{t(`items.${report.key}.title`)}</p>
                          <p className="mt-1 text-sm text-muted-foreground">{t(`items.${report.key}.description`)}</p>
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}
    </DashboardShell>
  );
}
