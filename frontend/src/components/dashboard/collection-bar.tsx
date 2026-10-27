"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { useLocale, useTranslations } from "next-intl";
import { getRevenue } from "@/lib/api";
import { Card } from "@/components/ui/card";

/**
 * Collected against invoiced, as one proportional bar (§16, §17).
 *
 * A collection rate is a ratio, and a ratio is easier to judge as a length
 * than as a percentage sitting on its own. The two segments are the whole
 * invoiced amount, so the gap is the money still out.
 */
export function CollectionBar() {
  const { user } = useAuth();
  const t = useTranslations("dashboard.collection");
  const locale = useLocale();

  const { data } = useQuery({
    queryKey: ["dashboard", "revenue"],
    queryFn: () => getRevenue(30),
    enabled: can(user, "dashboard.revenue"),
  });

  if (!data) return null;

  const invoiced = Number(data.invoicedTotal);
  const collected = Number(data.collectedTotal);
  const outstanding = Math.max(invoiced - collected, 0);
  // Nothing invoiced is not a 0% collection rate; it is no rate at all.
  const rate = invoiced > 0 ? Math.round((collected / invoiced) * 100) : null;

  const fmt = (n: number) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US").format(n);

  return (
    <Card className="gap-4 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">
          {t("title", { days: data.windowDays })}
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          {rate === null ? t("nothingInvoiced") : t("rate", { percent: rate })}
        </span>
      </div>

      {invoiced > 0 && (
        <>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-muted">
            <div
              className="bg-primary"
              style={{ width: `${(collected / invoiced) * 100}%` }}
            />
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-primary" />
              <span className="text-muted-foreground">{t("collected")}</span>
              <span className="font-semibold tabular-nums">{fmt(collected)}</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-muted-foreground/40" />
              <span className="text-muted-foreground">{t("outstanding")}</span>
              <span className="font-semibold tabular-nums">
                {fmt(outstanding)}
              </span>
            </span>
          </div>
        </>
      )}
    </Card>
  );
}
