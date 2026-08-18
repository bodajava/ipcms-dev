"use client";

import { useQuery } from "@tanstack/react-query";
import { PackageX, CalendarClock } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getInventoryAlerts } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function StockAlerts() {
  const t = useTranslations("dashboard.alerts");
  const locale = useLocale();
  const { data, isLoading } = useQuery({
    queryKey: ["inventory", "alerts"],
    queryFn: getInventoryAlerts,
  });

  const name = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const nothing = !isLoading && !data?.lowStock.length && !data?.expiring.length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted md:col-span-2" />
        ) : nothing ? (
          <p className="text-sm text-muted-foreground md:col-span-2">{t("none")}</p>
        ) : (
          <>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <PackageX className="size-4 text-[var(--status-warning)]" />
                {t("lowStock")}
              </h3>
              <ul className="space-y-2">
                {data!.lowStock.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate">{name(p.nameEn, p.nameAr)}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {p.onHand} {t("onHand")} · {t("reorderAt")} {p.reorderLevel}
                    </span>
                  </li>
                ))}
                {!data!.lowStock.length && (
                  <li className="text-sm text-muted-foreground">—</li>
                )}
              </ul>
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <CalendarClock className="size-4 text-[var(--status-warning)]" />
                {t("expiring")}
              </h3>
              <ul className="space-y-2">
                {data!.expiring.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate">
                      {name(b.product.nameEn, b.product.nameAr)}
                      <span className="ms-2 font-mono text-xs text-muted-foreground">
                        {b.batchNo}
                      </span>
                    </span>
                    <Badge variant="outline" className="shrink-0 tabular-nums">
                      {new Date(b.expiryDate).toLocaleDateString(locale, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </Badge>
                  </li>
                ))}
                {!data!.expiring.length && (
                  <li className="text-sm text-muted-foreground">—</li>
                )}
              </ul>
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
