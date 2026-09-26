"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getCustomerStatement,
  getReceivablesAging,
  type AgingRow,
  type CustomerStatement,
} from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { AgingTable } from "@/components/finance/aging-table";
import {
  Amount,
  DateInput,
  DateRange,
  FinanceTabs,
  isoToday,
  isoYearStart,
  useDate,
  useMoney,
} from "@/components/finance/finance-ui";
import { DocumentDialog, Figure } from "@/components/reports/document-dialog";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/** The payment methods with a label under paymentMethod.* */
const PAYMENT_METHODS = new Set(["CASH", "BANK_TRANSFER", "CHEQUE", "CARD"]);

export default function ReceivablesPage() {
  const t = useTranslations("finance");
  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <FinanceTabs />
      <Receivables />
    </DashboardShell>
  );
}

function Receivables() {
  const t = useTranslations("finance");
  const [asOf, setAsOf] = useState(isoToday());
  const [customer, setCustomer] = useState<AgingRow | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "receivables-aging", asOf],
    queryFn: () => getReceivablesAging(asOf),
  });

  return (
    <>
      <AgingTable
        title={t("receivables.title")}
        partyLabel={t("receivables.party")}
        data={data}
        isLoading={isLoading}
        error={error}
        filename={`receivables-aging-${asOf}`}
        action={
          <>
            <DateInput label={t("common.asOf")} value={asOf} onChange={setAsOf} />
            <Button asChild size="sm" variant="ghost">
              <Link href="/invoices">{t("receivables.invoicesLink")}</Link>
            </Button>
          </>
        }
        onOpen={setCustomer}
        openLabel={t("receivables.statementAction")}
      />
      {customer ? (
        <CustomerStatementDialog
          customerId={customer.id}
          name={customer.name}
          onClose={() => setCustomer(null)}
        />
      ) : null}
    </>
  );
}

/** كشف حساب عميل: what was invoiced and paid, with a running balance. */
function CustomerStatementDialog({
  customerId,
  name,
  onClose,
}: {
  customerId: string;
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("finance");
  const tMethod = useTranslations("paymentMethod");
  const money = useMoney();
  const date = useDate();
  // Each line is worded here from its facts, in the reader's language —
  // the server sends a due date and a payment method code, not a sentence.
  const detail = (l: CustomerStatement["lines"][number]) =>
    l.kind === "INVOICE"
      ? l.dueDate
        ? t("statement.dueOn", { date: date(l.dueDate) })
        : ""
      : t("statement.paidBy", {
          method: l.method && PAYMENT_METHODS.has(l.method) ? tMethod(l.method) : (l.method ?? ""),
          invoice: l.invoiceReference ?? "",
        });
  const [from, setFrom] = useState(isoYearStart());
  const [to, setTo] = useState(isoToday());
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "customer-statement", customerId, from, to],
    queryFn: () => getCustomerStatement(customerId, from, to),
  });
  const title = t("statement.title", { name });

  return (
    <DocumentDialog
      title={title}
      subtitle={`${from} → ${to}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`statement-${data?.customer.code ?? customerId}`}
      pdf={
        data
          ? {
              title,
              subtitle: `${data.customer.code} · ${from} → ${to}`,
              summary: [
                { label: t("common.opening"), value: money(data.opening) },
                { label: t("common.debit"), value: money(data.debits) },
                { label: t("common.credit"), value: money(data.credits) },
                { label: t("common.closing"), value: money(data.closing) },
              ],
              columns: [
                { key: "date", label: t("common.date") },
                { key: "reference", label: t("common.reference") },
                { key: "description", label: t("statement.description") },
                { key: "debit", label: t("common.debit") },
                { key: "credit", label: t("common.credit") },
                { key: "balance", label: t("common.balance") },
              ],
              rows: data.lines.map((l) => ({
                date: date(l.date),
                reference: l.reference,
                description: `${t(l.kind === "INVOICE" ? "statement.invoice" : "statement.payment")} · ${detail(l)}`,
                debit: Number(l.debit) ? money(l.debit) : "",
                credit: Number(l.credit) ? money(l.credit) : "",
                balance: money(l.balance),
              })),
            }
          : undefined
      }
    >
      <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
      {data ? (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure label={t("common.opening")} value={money(data.opening)} />
            <Figure label={t("common.debit")} value={money(data.debits)} />
            <Figure label={t("common.credit")} value={money(data.credits)} />
            <Figure
              label={t("common.closing")}
              value={money(data.closing)}
              tone={Number(data.closing) > 0 ? "danger" : undefined}
            />
          </div>
          {data.lines.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.date")}</TableHead>
                    <TableHead>{t("common.reference")}</TableHead>
                    <TableHead className="text-end">{t("common.debit")}</TableHead>
                    <TableHead className="text-end">{t("common.credit")}</TableHead>
                    <TableHead className="text-end">{t("common.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((l) => (
                    <TableRow key={`${l.kind}-${l.id}`}>
                      <TableCell className="whitespace-nowrap tabular-nums">{date(l.date)}</TableCell>
                      <TableCell>
                        <div className="text-sm">
                          {t(l.kind === "INVOICE" ? "statement.invoice" : "statement.payment")}{" "}
                          <bdi className="font-mono text-xs">{l.reference}</bdi>
                        </div>
                        <div className="text-xs text-muted-foreground">{detail(l)}</div>
                      </TableCell>
                      <TableCell className="text-end">{Number(l.debit) ? <Amount value={l.debit} /> : ""}</TableCell>
                      <TableCell className="text-end">{Number(l.credit) ? <Amount value={l.credit} /> : ""}</TableCell>
                      <TableCell className="text-end"><Amount value={l.balance} strong /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("common.empty")}</p>
          )}
        </>
      ) : null}
    </DocumentDialog>
  );
}
