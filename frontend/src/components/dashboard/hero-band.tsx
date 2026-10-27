"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { CalendarCheck, HardHat, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  getDashboardSummary,
  getRevenue,
  type DashboardSummary,
} from "@/lib/api";
import { Card } from "@/components/ui/card";

/**
 * The first thing management sees each morning (§18, §22).
 *
 * One figure leads — what the company is owed — because that is the number a
 * daily board is read for. The three blocks beside it answer "and what is
 * happening today", which §22 puts first in the daily routine. Everything
 * else on the page is detail underneath this.
 */

// Piastres set back: the pounds are what is being read.
function Money({ value, locale }: { value: string | number; locale: string }) {
  const intlLocale = locale === "ar" ? "ar-EG" : "en-US";
  const decimal = new Intl.NumberFormat(intlLocale)
    .formatToParts(1.1)
    .find((part) => part.type === "decimal")?.value ?? ".";
  const [whole, fraction] = new Intl.NumberFormat(intlLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(Number(value))
    .split(decimal);

  return (
    <>
      {whole}
      {Math.round(Math.abs(Number(value)) * 100) % 100 !== 0 && (
        <span className="text-[0.55em] font-semibold text-muted-foreground">
          {decimal}{fraction}
        </span>
      )}
    </>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  alarming,
}: {
  icon: typeof CalendarCheck;
  label: string;
  value: number | undefined;
  alarming?: boolean;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </span>
      <span
        className={`text-2xl font-bold tabular-nums ${
          alarming && (value ?? 0) > 0 ? "text-destructive" : ""
        }`}
      >
        {value ?? "—"}
      </span>
    </div>
  );
}

export function HeroBand() {
  const { user } = useAuth();
  const t = useTranslations("dashboard.hero");
  const tKpi = useTranslations("dashboard.kpi");
  const locale = useLocale();
  const intlLocale = locale === "ar" ? "ar-EG" : "en-US";

  const { data } = useQuery({
    queryKey: ["dashboard", "summary"],
    queryFn: getDashboardSummary,
  });
  const { data: revenue } = useQuery({
    queryKey: ["dashboard", "revenue"],
    queryFn: () => getRevenue(30),
    enabled: can(user, "dashboard.revenue"),
  });

  const summary = data as DashboardSummary | undefined;
  const overdue = Number(summary?.overdueAmount ?? 0);
  const outstanding = Number(summary?.outstandingAmount ?? 0);

  // What share of the outstanding book is already late. Guarded, because a
  // company with nothing outstanding is not 100% overdue.
  const overdueShare =
    outstanding > 0 ? Math.round((overdue / outstanding) * 100) : 0;

  return (
    <Card className="gap-0 p-6 sm:p-7">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-10">
        <div className="grid content-start gap-2">
          <span className="text-sm text-muted-foreground">{t("owed")}</span>

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
            <span className="text-[2.75rem] leading-none font-extrabold tracking-tight tabular-nums sm:text-[3.25rem]">
              <Money value={outstanding} locale={locale} />
            </span>
            {overdue > 0 && (
              <span className="rounded-full bg-destructive/12 px-2.5 py-1 text-xs font-semibold text-destructive tabular-nums">
                {t("overdueShare", { percent: overdueShare })}
              </span>
            )}
          </div>

          {revenue && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {t("collected", {
                collected: new Intl.NumberFormat(intlLocale).format(
                  Number(revenue.collectedTotal),
                ),
                invoiced: new Intl.NumberFormat(intlLocale).format(
                  Number(revenue.invoicedTotal),
                ),
                days: revenue.windowDays,
              })}
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4 self-center border-t pt-6 lg:border-t-0 lg:border-s lg:ps-10 lg:pt-0">
          <Stat
            icon={CalendarCheck}
            label={tKpi("visitsToday")}
            value={summary?.visitsToday}
          />
          <Stat
            icon={TriangleAlert}
            label={tKpi("overdueVisits")}
            value={summary?.overdueVisits}
            alarming
          />
          <Stat
            icon={HardHat}
            label={tKpi("techniciansOnDuty")}
            value={summary?.techniciansOnDuty}
          />
        </div>
      </div>
    </Card>
  );
}
