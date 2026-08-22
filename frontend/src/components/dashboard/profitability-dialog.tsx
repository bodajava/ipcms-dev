"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getCustomerProfitability, type CustomerRow } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Revenue against the cost of serving one customer (§17).
 *
 * The figure is a contribution margin, before overhead, and says so on the
 * screen. This system does not allocate vehicles, premises or idle time to
 * jobs — that is an accounting policy — so calling it profit would overstate
 * what is known.
 *
 * When a job had an input with no cost on file the total is a floor, and the
 * dialog says which jobs rather than presenting an incomplete number as a
 * finished one.
 */
export function ProfitabilityDialog({
  customer,
  onClose,
}: {
  customer: CustomerRow;
  onClose: () => void;
}) {
  const t = useTranslations("customers.profitability");
  const tForms = useTranslations("forms");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["profitability", customer.id],
    queryFn: () => getCustomerProfitability(customer.id),
  });

  const money = (v: string) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(v));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{customer.name}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 py-4">
          {isLoading && (
            <p className="text-sm text-muted-foreground">{tForms("saving")}</p>
          )}
          {error && (
            <p className="text-sm text-destructive">{t("error")}</p>
          )}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <Figure label={t("revenue")} value={money(data.revenue)} />
                <Figure label={t("cost")} value={money(data.cost)} />
              </div>

              <div className="rounded-lg border p-4">
                <span className="text-xs text-muted-foreground">
                  {t("contribution")}
                </span>
                <div className="mt-1 flex items-baseline gap-3">
                  <span
                    className={`text-3xl font-bold tabular-nums ${
                      Number(data.contributionMargin) < 0 ? "text-destructive" : ""
                    }`}
                  >
                    {money(data.contributionMargin)}
                  </span>
                  {data.marginPercent !== null && (
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {data.marginPercent}%
                    </span>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("beforeOverhead")}
                </p>
              </div>

              <p className="text-xs text-muted-foreground">
                {t("jobsCosted", { count: data.jobsCosted })}
              </p>

              {data.jobsWithMissingCosts.length > 0 && (
                <p className="rounded-md border border-[var(--status-warning)]/40 px-3 py-2 text-xs text-[var(--status-warning)]">
                  {t("incomplete", {
                    refs: data.jobsWithMissingCosts.join(", "),
                  })}
                </p>
              )}
            </>
          )}
        </div>

        <DialogFooter>
          {data ? <OfficialPdfButton filename={`customer-profitability-${customer.code}`} payload={{ title: t("title"), subtitle: `${customer.code} · ${customer.name}`, summary: [{ label: t("revenue"), value: money(data.revenue) }, { label: t("cost"), value: money(data.cost) }, { label: t("contribution"), value: money(data.contributionMargin) }, { label: t("jobsCosted", { count: data.jobsCosted }), value: data.marginPercent == null ? "—" : `${data.marginPercent}%` }], columns: [{ key: "job", label: t("incomplete", { refs: "" }) }], rows: data.jobsWithMissingCosts.map((job) => ({ job })) }} /> : null}
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
    </div>
  );
}
