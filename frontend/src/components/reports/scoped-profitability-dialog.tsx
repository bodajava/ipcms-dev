"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getContractProfitability, getProjectProfitability } from "@/lib/api";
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

export function ScopedProfitabilityDialog({
  scope,
  subject,
  onClose,
}: {
  scope: "contract" | "project";
  subject: { id: string; reference: string; name: string };
  onClose: () => void;
}) {
  const t = useTranslations("customers.profitability");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const query = useQuery({
    queryKey: ["profitability", scope, subject.id],
    queryFn: () =>
      scope === "contract"
        ? getContractProfitability(subject.id)
        : getProjectProfitability(subject.id),
  });
  const money = (value: string) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", {
      maximumFractionDigits: 0,
    }).format(Number(value));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{subject.reference} — {subject.name}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 py-4">
          {query.isLoading ? <div className="h-28 animate-pulse rounded-lg bg-muted" /> : null}
          {query.error ? <p className="text-sm text-destructive">{t("error")}</p> : null}
          {query.data ? (
            <>
              <div className="grid grid-cols-2 gap-4">
                <Figure label={t("revenue")} value={money(query.data.revenue)} />
                <Figure label={t("cost")} value={money(query.data.cost)} />
              </div>
              <div className="rounded-lg border p-4">
                <span className="text-xs text-muted-foreground">{t("contribution")}</span>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className={`text-3xl font-bold tabular-nums ${Number(query.data.contributionMargin) < 0 ? "text-destructive" : ""}`}>
                    {money(query.data.contributionMargin)}
                  </span>
                  {query.data.marginPercent !== null ? <span className="text-sm text-muted-foreground">{query.data.marginPercent}%</span> : null}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">{t("beforeOverhead")}</p>
              </div>
              <p className="text-xs text-muted-foreground">{t("jobsCosted", { count: query.data.jobsCosted })}</p>
              {query.data.jobsWithMissingCosts.length ? <p className="rounded-md border border-[var(--status-warning)]/40 px-3 py-2 text-xs text-[var(--status-warning)]">{t("incomplete", { refs: query.data.jobsWithMissingCosts.join(", ") })}</p> : null}
            </>
          ) : null}
        </div>
        <DialogFooter>{query.data ? <OfficialPdfButton filename={`${scope}-profitability-${subject.reference}`} payload={{ title: t("title"), subtitle: `${subject.reference} · ${subject.name}`, summary: [{ label: t("revenue"), value: money(query.data.revenue) }, { label: t("cost"), value: money(query.data.cost) }, { label: t("contribution"), value: money(query.data.contributionMargin) }, { label: t("jobsCosted", { count: query.data.jobsCosted }), value: query.data.marginPercent == null ? "—" : `${query.data.marginPercent}%` }], columns: [{ key: "job", label: t("incomplete", { refs: "" }) }], rows: query.data.jobsWithMissingCosts.map((job) => ({ job })) }} /> : null}<Button variant="outline" onClick={onClose}>{tForms("close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1"><span className="text-xs text-muted-foreground">{label}</span><span className="text-xl font-semibold tabular-nums">{value}</span></div>;
}
