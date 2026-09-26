"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createTreasuryAccount,
  getBranches,
  getTreasuryStatement,
  transferBetweenTreasury,
  updateTreasuryAccount,
  type TreasuryAccountRow,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { DocumentDialog, Figure } from "@/components/reports/document-dialog";
import { useJournalMemo } from "@/components/finance/journal-memo";
import { StatusBadge } from "@/components/dashboard/status-badge";
import {
  Amount,
  DateRange,
  isoMonthStart,
  isoToday,
  useDate,
  useMoney,
} from "@/components/finance/finance-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const NONE = "NONE";

/**
 * A cash box or bank account. Creating one also creates its ledger account
 * under Cash or Banks, and can post the balance it starts with.
 */
export function TreasuryAccountDialog({
  account,
  onClose,
}: {
  account?: TreasuryAccountRow;
  onClose?: () => void;
}) {
  const t = useTranslations("finance.treasury.form");
  const tKind = useTranslations("finance.treasury.kind");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const editing = !!account;

  const [open, setOpen] = useState(editing);
  const [code, setCode] = useState(account?.code ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [kind, setKind] = useState<string>(account?.kind ?? "BANK");
  const [bankName, setBankName] = useState(account?.bankName ?? "");
  const [accountNumber, setAccountNumber] = useState(account?.accountNumber ?? "");
  const [iban, setIban] = useState(account?.iban ?? "");
  const [branchId, setBranchId] = useState(account?.branchId ?? NONE);
  const [openingBalance, setOpeningBalance] = useState("");
  const [openingDate, setOpeningDate] = useState(isoToday());
  const [isActive, setIsActive] = useState(account?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);

  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });

  const close = () => {
    setOpen(false);
    setError(null);
    onClose?.();
  };

  const mutation = useMutation({
    mutationFn: () =>
      editing
        ? updateTreasuryAccount(account.id, {
            name,
            bankName: bankName || undefined,
            accountNumber: accountNumber || undefined,
            iban: iban || undefined,
            branchId: branchId === NONE ? undefined : branchId,
            isActive,
          })
        : createTreasuryAccount({
            code,
            name,
            kind,
            bankName: bankName || undefined,
            accountNumber: accountNumber || undefined,
            iban: iban || undefined,
            branchId: branchId === NONE ? undefined : branchId,
            openingBalance: openingBalance ? Number(openingBalance) : undefined,
            openingDate: openingBalance ? openingDate : undefined,
          }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      close();
      setCode("");
      setName("");
      setOpeningBalance("");
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      triggerLabel={editing ? "" : t("trigger")}
      title={editing ? t("editTitle", { code: account.code }) : t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!editing && !/^[0-9A-Za-z_-]{2,20}$/.test(code.trim())) {
          return setError(t("validation.code"));
        }
        if (name.trim().length < 2) return setError(t("validation.name"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("code")}>
          <Input
            value={code}
            disabled={editing}
            dir="ltr"
            placeholder="BANK-NBE"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </Field>
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind} disabled={editing}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["CASH", "BANK"] as const).map((k) => (
                <SelectItem key={k} value={k}>
                  {tKind(k)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {kind === "BANK" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t("bankName")}>
            <Input value={bankName} onChange={(e) => setBankName(e.target.value)} />
          </Field>
          <Field label={t("accountNumber")}>
            <Input dir="ltr" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
          </Field>
          <Field label={t("iban")}>
            <Input dir="ltr" value={iban} onChange={(e) => setIban(e.target.value)} />
          </Field>
        </div>
      ) : null}
      <Field label={t("branch")}>
        <Select value={branchId} onValueChange={setBranchId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>—</SelectItem>
            {branches?.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {locale === "ar" ? b.nameAr : b.nameEn}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {editing ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          {t("isActive")}
        </label>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("openingBalance")}>
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              dir="ltr"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
            />
          </Field>
          <Field label={t("openingDate")}>
            <Input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
          </Field>
        </div>
      )}
    </FormDialog>
  );
}

export function TransferDialog({ accounts }: { accounts: TreasuryAccountRow[] }) {
  const t = useTranslations("finance.treasury.transfer");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const active = accounts.filter((a) => a.isActive);
  const [open, setOpen] = useState(false);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(isoToday());
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      transferBetweenTreasury({ fromId, toId, amount: Number(amount), date, memo: memo || undefined }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      setOpen(false);
      setAmount("");
      setMemo("");
    },
    onError: () => setError(tForms("error")),
  });

  const picker = (value: string, onChange: (v: string) => void) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent>
        {active.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.code} · {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <ArrowLeftRight className="size-4" />
        {t("trigger")}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setError(null);
        }}
        triggerLabel=""
        title={t("title")}
        isPending={mutation.isPending}
        errorMessage={error}
        onSubmit={() => {
          setError(null);
          if (!fromId || !toId || fromId === toId) return setError(t("validation.accounts"));
          if (!(Number(amount) > 0)) return setError(t("validation.amount"));
          mutation.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("from")}>{picker(fromId, setFromId)}</Field>
          <Field label={t("to")}>{picker(toId, setToId)}</Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("amount")}>
            <Input
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              dir="ltr"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label={t("date")}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field label={t("memo")}>
          <Input value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
      </FormDialog>
    </>
  );
}

export function TreasuryStatementDialog({
  account,
  onClose,
}: {
  account: TreasuryAccountRow;
  onClose: () => void;
}) {
  const t = useTranslations("finance");
  const money = useMoney();
  const date = useDate();
  const [from, setFrom] = useState(isoMonthStart());
  const [to, setTo] = useState(isoToday());
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "treasury-statement", account.id, from, to],
    queryFn: () => getTreasuryStatement(account.id, from, to),
  });
  const tSource = useTranslations("finance.journalSource");
  const memo = useJournalMemo();

  return (
    <DocumentDialog
      title={t("treasury.statement.title", { name: account.name })}
      subtitle={`${account.code} · ${from} → ${to}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`statement-${account.code}`}
      pdf={
        data
          ? {
              title: t("treasury.statement.title", { name: account.name }),
              subtitle: `${from} → ${to}`,
              summary: [
                { label: t("common.opening"), value: money(data.opening) },
                { label: t("treasury.statement.inflow"), value: money(data.inflow) },
                { label: t("treasury.statement.outflow"), value: money(data.outflow) },
                { label: t("common.closing"), value: money(data.closing) },
              ],
              columns: [
                { key: "date", label: t("common.date") },
                { key: "reference", label: t("common.reference") },
                { key: "memo", label: t("common.memo") },
                { key: "debit", label: t("treasury.statement.inflow") },
                { key: "credit", label: t("treasury.statement.outflow") },
                { key: "balance", label: t("common.balance") },
              ],
              rows: data.lines.map((l) => ({
                date: date(l.date),
                reference: l.reference,
                memo: memo(l),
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
            <Figure label={t("treasury.statement.inflow")} value={money(data.inflow)} />
            <Figure label={t("treasury.statement.outflow")} value={money(data.outflow)} />
            <Figure label={t("common.closing")} value={money(data.closing)} />
          </div>
          {data.lines.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.date")}</TableHead>
                    <TableHead>{t("common.memo")}</TableHead>
                    <TableHead className="text-end">{t("treasury.statement.inflow")}</TableHead>
                    <TableHead className="text-end">{t("treasury.statement.outflow")}</TableHead>
                    <TableHead className="text-end">{t("common.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{date(l.date)}</TableCell>
                      <TableCell className="min-w-48">
                        <div className="text-sm">{memo(l)}</div>
                        <div className="text-xs text-muted-foreground">
                          <bdi className="font-mono">{l.reference}</bdi> · {tSource(l.sourceType)}
                        </div>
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
      {account.isActive ? null : <StatusBadge value="CLOSED" />}
    </DocumentDialog>
  );
}
