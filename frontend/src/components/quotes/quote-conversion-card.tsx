"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
import type { ContractRow, QuoteDetail } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { ContractVisitsDialog } from "@/components/reports/contract-visits-dialog";
import { Button } from "@/components/ui/button";
import { useQuoteMoney } from "@/components/quotes/quote-document";

/**
 * Where the quote went: the contract accepting it created, with its period,
 * value and visits, and the contract-visits report one click away.
 */
export function QuoteConversionCard({
  quote,
  currency,
  onAccept,
}: {
  quote: QuoteDetail;
  currency?: string;
  /** Offered when the quote can still be accepted and the user may. */
  onAccept?: () => void;
}) {
  const t = useTranslations("quotes.conversion");
  const tActions = useTranslations("quotes.actions");
  const locale = useLocale();
  const money = useQuoteMoney(currency);
  const [visitsOf, setVisitsOf] = useState<ContractRow | null>(null);
  const date = (v: string) => new Date(v).toLocaleDateString(locale, { dateStyle: "medium" });
  const open = quote.status === "DRAFT" || quote.status === "SENT";

  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      {quote.contracts.length ? (
        <ul className="grid gap-3">
          {quote.contracts.map((c) => (
            <li key={c.id} className="grid gap-1.5 rounded-lg bg-muted/50 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <bdi className="font-mono text-xs font-medium">{c.reference}</bdi>
                <StatusBadge value={c.status} />
              </div>
              <p className="text-xs text-muted-foreground">
                {c.site.name} · <bdi>{date(c.startDate)}</bdi> – <bdi>{date(c.endDate)}</bdi>
              </p>
              <div className="flex items-center justify-between gap-2">
                <bdi dir="ltr" className="font-medium tabular-nums">
                  {money(c.value)}
                </bdi>
                <span className="text-xs text-muted-foreground">
                  {t("visits", { count: c._count.visits })}
                </span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" onClick={() => setVisitsOf(c)}>
                  {t("visitsReport")}
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link href="/contracts">{t("openContracts")}</Link>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid gap-2 text-sm text-muted-foreground">
          <p>{open ? t("none") : t("closed")}</p>
          {open && onAccept ? (
            <Button size="sm" className="justify-self-start" onClick={onAccept}>
              {tActions("accept")}
            </Button>
          ) : null}
        </div>
      )}
      {visitsOf && <ContractVisitsDialog contract={visitsOf} onClose={() => setVisitsOf(null)} />}
    </section>
  );
}
