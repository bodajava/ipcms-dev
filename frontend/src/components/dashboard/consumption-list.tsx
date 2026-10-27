"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { useLocale, useTranslations } from "next-intl";
import { getMaterialConsumption } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * What was actually used, by product (§17, §21).
 *
 * §21 names this as the point of the system — tying pesticide consumption to
 * real work — so it belongs on the daily board rather than only in reports.
 * The share is of the quantity used, and each row carries the number of jobs
 * it went onto, because 4kg across two jobs and 4kg across twenty are
 * different facts.
 */
export function ConsumptionList() {
  const { user } = useAuth();
  const t = useTranslations("dashboard.consumption");
  const locale = useLocale();

  const { data, isLoading } = useQuery({
    queryKey: ["reports", "material-consumption"],
    queryFn: getMaterialConsumption,
    enabled: can(user, "reports.materialConsumption"),
  });

  const items = data?.items ?? [];
  // Shares are per unit, so they are only comparable within one unit. Litres
  // and kilograms summed together would be a meaningless denominator, so the
  // bar is scaled against the largest row instead.
  const max = items.reduce((m, i) => Math.max(m, Number(i.quantity)), 0);

  return (
    <Card className="gap-0">
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <span className="text-xs text-muted-foreground">{t("window")}</span>
      </CardHeader>
      <CardContent className="grid gap-3 pt-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        )}
        {!isLoading && items.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}
        {items.map((item) => (
          <div key={item.productId} className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate font-medium">
                {locale === "ar" ? item.nameAr : item.nameEn}
              </span>
              <span className="shrink-0 tabular-nums">
                {item.quantity}{" "}
                <span className="text-xs text-muted-foreground">
                  {item.unit.toLowerCase()}
                </span>
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{
                    width: max > 0 ? `${(Number(item.quantity) / max) * 100}%` : "0%",
                  }}
                />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {t("jobs", { count: item.workOrderCount })}
              </span>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
