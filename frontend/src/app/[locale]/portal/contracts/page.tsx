"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getPortalContracts, getPortalSites } from "@/lib/api";
import { PortalShell } from "@/components/portal/portal-shell";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatValue } from "@/components/reports/center/format";

export default function PortalContractsPage() {
  const t = useTranslations("portal.contracts");
  return (
    <PortalShell title={t("title")} subtitle={t("subtitle")}>
      <PortalContracts />
    </PortalShell>
  );
}

function PortalContracts() {
  const t = useTranslations("portal.contracts");
  const tFrequency = useTranslations("frequency");
  const locale = useLocale();
  const contracts = useQuery({ queryKey: ["portal", "contracts"], queryFn: getPortalContracts });
  const sites = useQuery({ queryKey: ["portal", "sites"], queryFn: getPortalSites });
  const date = (v: string | null) => (v ? formatValue(v, "date", locale) : "—");

  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <h2 className="text-base font-semibold">{t("contractsHeading")}</h2>
        {contracts.isLoading ? (
          <div className="h-32 animate-pulse rounded-xl bg-muted" />
        ) : !contracts.data?.length ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {contracts.data.map((c) => (
              <Card key={c.id}>
                <CardHeader>
                  <CardTitle className="text-base">
                    <bdi>{c.reference}</bdi> · {c.site.name}
                  </CardTitle>
                  <CardAction>
                    <StatusBadge value={c.status} />
                  </CardAction>
                </CardHeader>
                <CardContent className="grid gap-2 text-sm">
                  <p className="text-muted-foreground">
                    {date(c.startDate)} – {date(c.endDate)} · {tFrequency.has(c.frequency) ? tFrequency(c.frequency) : c.frequency}
                  </p>
                  {c.services.length ? (
                    <p>{c.services.map((s) => (locale === "ar" ? s.nameAr : s.nameEn)).join("، ")}</p>
                  ) : null}
                  <p className="text-muted-foreground">
                    {t("visits", { completed: c.visits.completed, scheduled: c.visits.scheduled, missed: c.visits.missed })}
                  </p>
                  <p className="font-medium tabular-nums">
                    {t("value")}: <bdi dir="ltr">{formatValue(c.value, "money", locale)}</bdi>
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-3">
        <h2 className="text-base font-semibold">{t("sitesHeading")}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {(sites.data ?? []).map((s) => (
            <Card key={s.id}>
              <CardContent className="grid gap-1 py-4 text-sm">
                <p className="font-medium">{s.name}</p>
                <p className="text-muted-foreground">
                  {s.address}, {s.city}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("lastVisit", { date: date(s.lastVisitAt) })} · {t("nextVisit", { date: date(s.nextVisitAt) })}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
