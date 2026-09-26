"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, HandCoins, Landmark, ReceiptText, TrendingUp, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getFinanceOverview,
  getFinanceSettings,
  runFinanceBackfill,
  updateFinanceSettings,
  type FinanceSettings,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { useRouter } from "@/i18n/navigation";
import { DashboardShell } from "@/components/dashboard/shell";
import { Amount, FinanceTabs, firstFinancePath, useDate, useMoney } from "@/components/finance/finance-ui";
import { Panel } from "@/components/reports/panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { can } from "@/lib/permissions";

export default function FinanceOverviewPage() {
  const t = useTranslations("finance");
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const mayView = can(user, "finance.view");
  // Someone who may open only another part of finance (sales and operations
  // follow receivables) lands on that part instead of an empty overview.
  const elsewhere = !isLoading && user && !mayView ? firstFinancePath(user) : null;
  useEffect(() => {
    if (elsewhere) router.replace(elsewhere);
  }, [elsewhere, router]);

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      {mayView ? (
        <>
          <OverviewCards />
          <TreasuryBalances />
          {can(user, "finance.closeBooks") ? <SettingsPanel /> : null}
          <p className="text-xs text-muted-foreground">{t("overview.periodicNote")}</p>
        </>
      ) : elsewhere || isLoading ? null : (
        <p className="rounded-md border border-dashed px-4 py-3 text-sm text-muted-foreground">
          {t("common.noAccess")}
        </p>
      )}
    </DashboardShell>
  );
}

function OverviewCards() {
  const t = useTranslations("finance.overview");
  const money = useMoney();
  const { data, isLoading } = useQuery({
    queryKey: ["finance", "overview"],
    queryFn: getFinanceOverview,
  });

  const cards = [
    { key: "cash", title: t("cashPosition"), value: data?.cashPosition, hint: t("cashHint"), icon: Landmark },
    {
      key: "ar",
      title: t("receivables"),
      value: data?.receivables,
      hint: data ? t("receivablesOverdue", { amount: money(data.receivablesOverdue) }) : "",
      icon: HandCoins,
      danger: Number(data?.receivablesOverdue ?? 0) > 0,
    },
    {
      key: "ap",
      title: t("payables"),
      value: data?.payables,
      hint: data ? t("payablesDue", { amount: money(data.payablesDueIn7Days) }) : "",
      icon: ReceiptText,
    },
    {
      key: "claims",
      title: t("claims"),
      value: data?.expensesAwaitingApproval.amount,
      hint: data ? t("claimsHint", { count: data.expensesAwaitingApproval.count }) : "",
      icon: Wallet,
    },
    {
      key: "profit",
      title: t("netProfit"),
      value: data?.netProfitMonthToDate,
      hint: t("netProfitHint"),
      icon: TrendingUp,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {cards.map(({ key, title, value, hint, icon: Icon, danger }) => (
        <Card key={key} className="gap-2 py-5">
          <CardHeader className="flex-row items-center justify-between gap-2 px-5 pb-0">
            <CardTitle className="text-xs font-medium text-muted-foreground">{title}</CardTitle>
            <Icon className="size-4 shrink-0 text-muted-foreground/60" />
          </CardHeader>
          <CardContent className="grid gap-1 px-5">
            {isLoading || value === undefined ? (
              <span className="block h-8 w-24 animate-pulse rounded bg-muted" />
            ) : (
              <span className="text-2xl font-bold tracking-tight">
                <Amount value={value} />
              </span>
            )}
            <span className={`text-xs ${danger ? "text-destructive" : "text-muted-foreground"}`}>
              {hint}
            </span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function TreasuryBalances() {
  const t = useTranslations("finance");
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "overview"],
    queryFn: getFinanceOverview,
  });
  return (
    <Panel
      title={t("overview.treasuryTitle")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.treasury.length}
    >
      <ul className="divide-y">
        {data?.treasury.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <Banknote className="size-4 shrink-0 text-muted-foreground" />
              <bdi className="font-mono text-xs text-muted-foreground">{a.code}</bdi>
              <span className="truncate">{a.name}</span>
            </span>
            <Amount value={a.closing} strong />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function SettingsPanel() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "settings"],
    queryFn: getFinanceSettings,
  });
  const t = useTranslations("finance.overview.settings");
  return (
    <Panel title={t("title")} isLoading={isLoading} error={error}>
      {data ? <SettingsForm key={JSON.stringify(data)} settings={data} /> : null}
    </Panel>
  );
}

function SettingsForm({ settings }: { settings: FinanceSettings }) {
  const t = useTranslations("finance.overview.settings");
  const tForms = useTranslations("forms");
  const date = useDate();
  const queryClient = useQueryClient();
  const [closed, setClosed] = useState(settings.booksClosedThrough?.slice(0, 10) ?? "");
  const [limit, setLimit] = useState(settings.expenseApprovalLimit ?? "");
  const [message, setMessage] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      updateFinanceSettings({
        booksClosedThrough: closed || null,
        expenseApprovalLimit: limit === "" ? null : Number(limit),
      }),
    onSuccess: () => {
      setMessage(t("saved"));
      queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: () => setMessage(tForms("error")),
  });
  const backfill = useMutation({
    mutationFn: runFinanceBackfill,
    onSuccess: (r) => {
      setMessage(
        t("backfillDone", {
          invoices: r.invoices,
          payments: r.payments,
          expenses: r.expenses,
          skipped: r.skippedClosed,
        }),
      );
      queryClient.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: () => setMessage(tForms("error")),
  });

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm font-medium">
          {t("booksClosedThrough")}
          <Input type="date" value={closed} onChange={(e) => setClosed(e.target.value)} />
          <span className="text-xs font-normal text-muted-foreground">
            {settings.booksClosedThrough ? date(settings.booksClosedThrough) : t("booksOpen")}
          </span>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          {t("approvalLimit")}
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            dir="ltr"
            placeholder={t("noLimit")}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? tForms("saving") : t("save")}
        </Button>
        <Button variant="outline" disabled={backfill.isPending} onClick={() => backfill.mutate()}>
          {t("backfill")}
        </Button>
        {message ? <span className="text-sm text-muted-foreground">{message}</span> : null}
      </div>
      <p className="text-xs text-muted-foreground">{t("backfillHint")}</p>
    </div>
  );
}
