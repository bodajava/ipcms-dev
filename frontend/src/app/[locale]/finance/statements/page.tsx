"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getBalanceSheet,
  getCashFlow,
  getProfitAndLoss,
  getTrialBalance,
  type StatementSection,
} from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import {
  Amount,
  DateInput,
  DateRange,
  FinanceTabs,
  isoToday,
  isoYearStart,
  useAccountName,
  useMoney,
} from "@/components/finance/finance-ui";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import { Panel } from "@/components/reports/panel";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/** القوائم المالية: every figure comes straight from the general ledger. */
export default function StatementsPage() {
  const t = useTranslations("finance");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      <Statements />
    </DashboardShell>
  );
}

// Holds the date window. Kept below the shell, which must stay free of
// "today" so it can prerender.
function Statements() {
  const [from, setFrom] = useState(isoYearStart());
  const [to, setTo] = useState(isoToday());
  return (
    <>
      <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
      <ProfitAndLossPanel from={from} to={to} />
      <BalanceSheetPanel />
      <TrialBalancePanel from={from} to={to} />
      <CashFlowPanel from={from} to={to} />
    </>
  );
}

/** Rows of one statement section, indented by depth; headers in bold. */
function SectionRows({ section, label }: { section: StatementSection; label: string }) {
  const name = useAccountName();
  return (
    <>
      <TableRow className="bg-muted/40">
        <TableCell colSpan={2} className="font-semibold">
          {label}
        </TableCell>
      </TableRow>
      {section.rows.map((r) => (
        <TableRow key={r.id}>
          <TableCell
            className={r.isPostable ? "" : "font-medium"}
            style={{ paddingInlineStart: `${0.5 + r.depth * 1.25}rem` }}
          >
            <bdi className="me-2 font-mono text-xs text-muted-foreground">{r.code}</bdi>
            {name(r)}
          </TableCell>
          <TableCell className="text-end">
            <Amount value={r.amount} strong={!r.isPostable} />
          </TableCell>
        </TableRow>
      ))}
    </>
  );
}

function usePdfRows() {
  const money = useMoney();
  const name = useAccountName();
  return (section: StatementSection) =>
    section.rows.map((r) => ({
      account: `${"  ".repeat(r.depth)}${r.code} ${name(r)}`,
      amount: money(r.amount),
    }));
}

function ProfitAndLossPanel({ from, to }: { from: string; to: string }) {
  const t = useTranslations("finance.statements");
  const money = useMoney();
  const pdfRows = usePdfRows();
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "pnl", from, to],
    queryFn: () => getProfitAndLoss(from, to),
  });
  return (
    <Panel
      title={t("pnl")}
      isLoading={isLoading}
      error={error}
      action={
        data ? (
          <OfficialPdfButton
            filename={`profit-and-loss-${from}-${to}`}
            payload={{
              title: t("pnl"),
              subtitle: `${from} → ${to}`,
              summary: [
                { label: t("income"), value: money(data.income.total) },
                { label: t("expenses"), value: money(data.expenses.total) },
                { label: t("netProfit"), value: money(data.netProfit) },
              ],
              columns: [
                { key: "account", label: t("account") },
                { key: "amount", label: t("netProfit") },
              ],
              rows: [...pdfRows(data.income), ...pdfRows(data.expenses)],
            }}
          />
        ) : undefined
      }
    >
      {data ? (
        <Table>
          <TableBody>
            <SectionRows section={data.income} label={t("income")} />
            <SectionRows section={data.expenses} label={t("expenses")} />
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">{t("netProfit")}</TableCell>
              <TableCell className="text-end text-base">
                <Amount value={data.netProfit} strong />
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      ) : null}
    </Panel>
  );
}

function BalanceSheetPanel() {
  const t = useTranslations("finance");
  const money = useMoney();
  const pdfRows = usePdfRows();
  const [asOf, setAsOf] = useState(isoToday());
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "balance-sheet", asOf],
    queryFn: () => getBalanceSheet(asOf),
  });
  return (
    <Panel
      title={t("statements.balanceSheet")}
      isLoading={isLoading}
      error={error}
      action={
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label={t("common.asOf")} value={asOf} onChange={setAsOf} />
          {data ? (
            <OfficialPdfButton
              filename={`balance-sheet-${asOf}`}
              payload={{
                title: t("statements.balanceSheet"),
                subtitle: `${t("common.asOf")} ${asOf}`,
                summary: [
                  { label: t("statements.assets"), value: money(data.assets.total) },
                  { label: t("statements.liabilities"), value: money(data.liabilities.total) },
                  { label: t("statements.equity"), value: money(data.equity.total) },
                  { label: t("statements.currentEarnings"), value: money(data.currentEarnings) },
                ],
                columns: [
                  { key: "account", label: t("statements.account") },
                  { key: "amount", label: t("common.balance") },
                ],
                rows: [
                  ...pdfRows(data.assets),
                  ...pdfRows(data.liabilities),
                  ...pdfRows(data.equity),
                  { account: t("statements.currentEarnings"), amount: money(data.currentEarnings) },
                ],
              }}
            />
          ) : null}
        </div>
      }
    >
      {data ? (
        <div className="grid gap-3">
          <Badge variant={data.balanced ? "secondary" : "destructive"} className="w-fit">
            {data.balanced ? t("statements.balanced") : t("statements.unbalanced")}
          </Badge>
          <div className="grid gap-6 lg:grid-cols-2">
            <Table>
              <TableBody>
                <SectionRows section={data.assets} label={t("statements.assets")} />
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">{t("statements.assets")}</TableCell>
                  <TableCell className="text-end">
                    <Amount value={data.assets.total} strong />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <Table>
              <TableBody>
                <SectionRows section={data.liabilities} label={t("statements.liabilities")} />
                <SectionRows section={data.equity} label={t("statements.equity")} />
                <TableRow>
                  <TableCell className="ps-8">{t("statements.currentEarnings")}</TableCell>
                  <TableCell className="text-end">
                    <Amount value={data.currentEarnings} />
                  </TableCell>
                </TableRow>
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell className="font-semibold">{t("statements.liabilitiesAndEquity")}</TableCell>
                  <TableCell className="text-end">
                    <Amount value={data.liabilitiesAndEquity} strong />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

function TrialBalancePanel({ from, to }: { from: string; to: string }) {
  const t = useTranslations("finance.statements");
  const money = useMoney();
  const name = useAccountName();
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "trial-balance", from, to],
    queryFn: () => getTrialBalance(from, to),
  });
  return (
    <Panel
      title={t("trialBalance")}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.rows.length}
      action={
        data ? (
          <OfficialPdfButton
            filename={`trial-balance-${from}-${to}`}
            payload={{
              title: t("trialBalance"),
              subtitle: `${from} → ${to}`,
              columns: [
                { key: "account", label: t("account") },
                { key: "debit", label: t("debit") },
                { key: "credit", label: t("credit") },
                { key: "closingDebit", label: t("closingDebit") },
                { key: "closingCredit", label: t("closingCredit") },
              ],
              rows: [
                ...data.rows.map((r) => ({
                  account: `${r.code} ${name(r)}`,
                  debit: money(r.debit),
                  credit: money(r.credit),
                  closingDebit: money(r.closingDebit),
                  closingCredit: money(r.closingCredit),
                })),
                {
                  account: "",
                  debit: money(data.totals.debit),
                  credit: money(data.totals.credit),
                  closingDebit: money(data.totals.closingDebit),
                  closingCredit: money(data.totals.closingCredit),
                },
              ],
            }}
          />
        ) : undefined
      }
    >
      {data ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("account")}</TableHead>
              <TableHead className="text-end">{t("debit")}</TableHead>
              <TableHead className="text-end">{t("credit")}</TableHead>
              <TableHead className="text-end">{t("closingDebit")}</TableHead>
              <TableHead className="text-end">{t("closingCredit")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <bdi className="me-2 font-mono text-xs text-muted-foreground">{r.code}</bdi>
                  {name(r)}
                </TableCell>
                {(["debit", "credit", "closingDebit", "closingCredit"] as const).map((k) => (
                  <TableCell key={k} className="text-end">
                    {Number(r[k]) ? <Amount value={r[k]} /> : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell>
                <Badge variant={data.balanced ? "secondary" : "destructive"}>
                  {data.balanced ? t("balanced") : t("unbalanced")}
                </Badge>
              </TableCell>
              {(["debit", "credit", "closingDebit", "closingCredit"] as const).map((k) => (
                <TableCell key={k} className="text-end">
                  <Amount value={data.totals[k]} strong />
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      ) : null}
    </Panel>
  );
}

function CashFlowPanel({ from, to }: { from: string; to: string }) {
  const t = useTranslations("finance.statements");
  const money = useMoney();
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "cash-flow", from, to],
    queryFn: () => getCashFlow(from, to),
  });
  const lines = data
    ? ([
        ["opening", data.opening, true],
        ["collections", data.collections, false],
        ["supplierPayments", data.supplierPayments, false],
        ["expensePayments", data.expensePayments, false],
        ["operating", data.operating, true],
        ["other", data.other, false],
        ["transfers", data.transfers, false],
        ["netChange", data.netChange, true],
        ["closing", data.closing, true],
      ] as const)
    : [];
  return (
    <Panel
      title={t("cashFlow")}
      isLoading={isLoading}
      error={error}
      action={
        data ? (
          <OfficialPdfButton
            filename={`cash-flow-${from}-${to}`}
            payload={{
              title: t("cashFlow"),
              subtitle: `${from} → ${to}`,
              columns: [
                { key: "item", label: t("account") },
                { key: "amount", label: t("netChange") },
              ],
              rows: [
                ...lines.map(([k, v]) => ({ item: t(k), amount: money(v) })),
                ...data.accounts.map((a) => ({
                  item: `${a.code} ${a.name}`,
                  amount: `${money(a.opening)} → ${money(a.closing)}`,
                })),
              ],
            }}
          />
        ) : undefined
      }
    >
      {data ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Table>
            <TableBody>
              {lines.map(([k, v, strong]) => (
                <TableRow key={k}>
                  <TableCell className={strong ? "font-semibold" : "ps-6"}>{t(k)}</TableCell>
                  <TableCell className="text-end">
                    <Amount value={v} strong={strong} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("account")}</TableHead>
                <TableHead className="text-end">{t("opening")}</TableHead>
                <TableHead className="text-end">{t("closing")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <bdi className="me-2 font-mono text-xs text-muted-foreground">{a.code}</bdi>
                    {a.name}
                  </TableCell>
                  <TableCell className="text-end">
                    <Amount value={a.opening} />
                  </TableCell>
                  <TableCell className="text-end">
                    <Amount value={a.closing} strong />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </Panel>
  );
}
