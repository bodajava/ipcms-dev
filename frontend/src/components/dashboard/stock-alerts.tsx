"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarClock, CalendarX, PackageX, TriangleAlert, Warehouse } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getInventoryAlerts, type AlertBatch } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

/**
 * What needs attention in stock right now (§11): products below their
 * reorder level (company-wide and per warehouse), expired batches that must
 * not be used, batches about to expire, and negative balances.
 */
export function StockAlerts() {
  const t = useTranslations("dashboard.alerts");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const { user } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ["inventory", "alerts"],
    queryFn: getInventoryAlerts,
    enabled: can(user, "inventory.read"),
  });

  const name = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const date = (v: string) =>
    new Date(v).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
  const nothing =
    !isLoading &&
    !data?.lowStock.length &&
    !data?.warehouseLowStock?.length &&
    !data?.expiring.length &&
    !data?.expired?.length &&
    !data?.negative?.length;

  const batchList = (rows: AlertBatch[], tone: "danger" | "warning") => (
    <ul className="space-y-2">
      {rows.map((b) => (
        <li key={b.id} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">
            {name(b.product.nameEn, b.product.nameAr)}
            <span className="ms-2 font-mono text-xs text-muted-foreground">{b.batchNo}</span>
            <span className="ms-2 text-xs text-muted-foreground">{b.warehouse.name}</span>
          </span>
          <Badge
            variant={tone === "danger" ? "destructive" : "outline"}
            className="shrink-0 tabular-nums"
          >
            {date(b.expiryDate)}
          </Badge>
        </li>
      ))}
    </ul>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{t("title")}</CardTitle>
        {can(user, "stockAlerts.read") ? (
          <Link href="/stock-alerts" className="text-sm text-[var(--accent-text)] hover:underline">
            {t("viewAll")}
          </Link>
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted md:col-span-2" />
        ) : nothing ? (
          <p className="text-sm text-muted-foreground md:col-span-2">{t("none")}</p>
        ) : (
          <>
            {data!.negative?.length ? (
              <section className="md:col-span-2">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-destructive">
                  <TriangleAlert className="size-4" />
                  {t("negative")}
                </h3>
                <ul className="space-y-2">
                  {data!.negative.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate">
                        {name(b.product.nameEn, b.product.nameAr)}
                        <span className="ms-2 font-mono text-xs text-muted-foreground">{b.batchNo}</span>
                        <span className="ms-2 text-xs text-muted-foreground">{b.warehouse.name}</span>
                      </span>
                      <span className="shrink-0 font-semibold text-destructive tabular-nums">
                        {qty.format(Number(b.quantity))} {tUnit(b.product.unit)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {data!.expired?.length ? (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-medium text-destructive">
                  <CalendarX className="size-4" />
                  {t("expired")}
                </h3>
                {batchList(data!.expired, "danger")}
              </section>
            ) : null}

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
                      {qty.format(Number(p.onHand))} {t("onHand")} · {t("reorderAt")}{" "}
                      {qty.format(Number(p.reorderLevel))}
                    </span>
                  </li>
                ))}
                {!data!.lowStock.length && <li className="text-sm text-muted-foreground">—</li>}
              </ul>
            </section>

            {data!.warehouseLowStock?.length ? (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <Warehouse className="size-4 text-[var(--status-warning)]" />
                  {t("warehouseLow")}
                </h3>
                <ul className="space-y-2">
                  {data!.warehouseLowStock.map((r) => (
                    <li
                      key={`${r.productId}:${r.warehouse.id}`}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="min-w-0 truncate">
                        {name(r.nameEn, r.nameAr)}
                        <span className="ms-2 text-xs text-muted-foreground">{r.warehouse.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {qty.format(Number(r.onHand))} · {t("reorderAt")} {qty.format(Number(r.reorderLevel))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <CalendarClock className="size-4 text-[var(--status-warning)]" />
                {t("expiring")}
              </h3>
              {data!.expiring.length ? (
                batchList(data!.expiring, "warning")
              ) : (
                <p className="text-sm text-muted-foreground">—</p>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}
