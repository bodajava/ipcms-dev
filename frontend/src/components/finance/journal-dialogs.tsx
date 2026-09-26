"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createManualJournal,
  getJournal,
  getLedgerAccounts,
  reverseJournal,
  type LedgerAccountRow,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { DocumentDialog } from "@/components/reports/document-dialog";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount, isoToday, useAccountName, useDate, useMoney } from "@/components/finance/finance-ui";
import { useJournalMemo } from "@/components/finance/journal-memo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/** Entries a person posted directly; the others are undone through their document. */
export const DIRECTLY_REVERSIBLE = ["MANUAL", "OPENING_BALANCE", "TREASURY_TRANSFER"];

// Control accounts move only with invoices and bills, so the picker leaves
// them out rather than letting the server refuse the entry.
const CONTROL_KEYS = new Set(["AR", "AP"]);

export function usePostableAccounts(enabled: boolean) {
  return useQuery({
    queryKey: ["finance", "accounts"],
    queryFn: () => getLedgerAccounts(),
    enabled,
    select: (rows: LedgerAccountRow[]) => rows.filter((a) => a.isPostable && a.isActive),
  });
}

export function AccountSelect({
  accounts,
  value,
  onChange,
  placeholder,
  exclude,
}: {
  accounts: LedgerAccountRow[] | undefined;
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  exclude?: (a: LedgerAccountRow) => boolean;
}) {
  const name = useAccountName();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {accounts
          ?.filter((a) => !exclude?.(a))
          .map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.code} · {name(a)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

interface Line {
  accountId: string;
  debit: string;
  credit: string;
  description: string;
}
const emptyLine = (): Line => ({ accountId: "", debit: "", credit: "", description: "" });

/**
 * A manual journal entry with any number of lines. The difference is shown
 * as the lines are typed, and saving stays disabled until the entry
 * balances, so an unbalanced entry never leaves the browser.
 */
export function ManualJournalDialog() {
  const t = useTranslations("finance.journals.manual");
  const tForms = useTranslations("forms");
  const money = useMoney();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(isoToday());
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [error, setError] = useState<string | null>(null);
  const { data: accounts } = usePostableAccounts(open);

  const cents = (v: string) => Math.round(Number(v || 0) * 100);
  const debit = lines.reduce((s, l) => s + cents(l.debit), 0);
  const credit = lines.reduce((s, l) => s + cents(l.credit), 0);
  const difference = debit - credit;
  const balanced = difference === 0 && debit > 0;

  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: () =>
      createManualJournal({
        date,
        memo,
        lines: lines
          .filter((l) => l.accountId && (cents(l.debit) || cents(l.credit)))
          .map((l) => ({
            accountId: l.accountId,
            debit: cents(l.debit) ? Number(l.debit) : undefined,
            credit: cents(l.credit) ? Number(l.credit) : undefined,
            description: l.description || undefined,
          })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      setOpen(false);
      setMemo("");
      setLines([emptyLine(), emptyLine()]);
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {t("trigger")}
      </Button>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (memo.trim().length < 3) return setError(t("validation.memo"));
            const used = lines.filter((l) => l.accountId || cents(l.debit) || cents(l.credit));
            if (
              used.length < 2 ||
              used.some((l) => !l.accountId || (!cents(l.debit) === !cents(l.credit)))
            ) {
              return setError(t("validation.lines"));
            }
            if (!balanced) return setError(t("validation.balance"));
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
            <Field label={t("date")}>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label={t("memo")}>
              <Input value={memo} maxLength={191} onChange={(e) => setMemo(e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-3">
            {lines.map((line, i) => (
              <div
                key={i}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_7rem_7rem_minmax(0,1fr)_auto] sm:items-end sm:border-0 sm:p-0"
              >
                <Field label={t("account")}>
                  <AccountSelect
                    accounts={accounts}
                    value={line.accountId}
                    onChange={(accountId) => update(i, { accountId })}
                    placeholder={t("accountPlaceholder")}
                    exclude={(a) => !!a.systemKey && CONTROL_KEYS.has(a.systemKey)}
                  />
                </Field>
                <Field label={t("debit")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={line.debit}
                    onChange={(e) => update(i, { debit: e.target.value, credit: e.target.value ? "" : line.credit })}
                  />
                </Field>
                <Field label={t("credit")}>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    dir="ltr"
                    value={line.credit}
                    onChange={(e) => update(i, { credit: e.target.value, debit: e.target.value ? "" : line.debit })}
                  />
                </Field>
                <Field label={t("memo")}>
                  <Input
                    value={line.description}
                    maxLength={191}
                    onChange={(e) => update(i, { description: e.target.value })}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeLine", { number: i + 1 })}
                  disabled={lines.length <= 2}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, emptyLine()])}>
                <Plus className="size-4" />
                {t("addLine")}
              </Button>
              <span
                className={`text-sm font-medium ${balanced ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}
              >
                {balanced ? t("balanced") : t("difference", { amount: money(Math.abs(difference) / 100) })}
              </span>
            </div>
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={mutation.isPending}>
              {tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending || !balanced}>
              {mutation.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function JournalDetailDialog({
  id,
  mayReverse,
  onClose,
}: {
  id: string;
  mayReverse: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("finance");
  const date = useDate();
  const name = useAccountName();
  const memo = useJournalMemo();
  const [reversing, setReversing] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "journal", id],
    queryFn: () => getJournal(id),
  });
  const totalDebit = data?.lines.reduce((s, l) => s + Number(l.debit), 0) ?? 0;
  const totalCredit = data?.lines.reduce((s, l) => s + Number(l.credit), 0) ?? 0;

  return (
    <>
      <DocumentDialog
        title={t("journals.detail.title", { reference: data?.reference ?? "" })}
        subtitle={data ? `${date(data.date)} · ${t(`journalSource.${data.sourceType}`)}` : undefined}
        isLoading={isLoading}
        error={error}
        onClose={onClose}
      >
        {data ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge value={data.status} />
              <span>{memo(data)}</span>
            </div>
            <div className="grid gap-1 text-xs text-muted-foreground">
              {data.postedBy ? <span>{t("journals.detail.postedBy", { name: data.postedBy.fullName })}</span> : null}
              {data.reversalOf ? <span>{t("journals.detail.reversalOf", { reference: data.reversalOf.reference })}</span> : null}
              {data.reversedBy ? <span>{t("journals.detail.reversedBy", { reference: data.reversedBy.reference })}</span> : null}
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.account")}</TableHead>
                    <TableHead>{t("journals.detail.party")}</TableHead>
                    <TableHead className="text-end">{t("common.debit")}</TableHead>
                    <TableHead className="text-end">{t("common.credit")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <bdi className="font-mono text-xs">{l.account.code}</bdi> {name(l.account)}
                        {l.description ? <div className="text-xs text-muted-foreground">{l.description}</div> : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {l.customer?.name ?? l.supplier?.name ?? l.project?.reference ?? "—"}
                      </TableCell>
                      <TableCell className="text-end">{Number(l.debit) ? <Amount value={l.debit} /> : ""}</TableCell>
                      <TableCell className="text-end">{Number(l.credit) ? <Amount value={l.credit} /> : ""}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={2} className="font-semibold">{t("common.total")}</TableCell>
                    <TableCell className="text-end"><Amount value={totalDebit} strong /></TableCell>
                    <TableCell className="text-end"><Amount value={totalCredit} strong /></TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            {mayReverse && data.status === "POSTED" && DIRECTLY_REVERSIBLE.includes(data.sourceType) ? (
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => setReversing(true)}>
                  {t("journals.detail.reverse")}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </DocumentDialog>
      {reversing && data ? (
        <ReverseJournalDialog
          id={data.id}
          reference={data.reference}
          onClose={() => setReversing(false)}
        />
      ) : null}
    </>
  );
}

function ReverseJournalDialog({
  id,
  reference,
  onClose,
}: {
  id: string;
  reference: string;
  onClose: () => void;
}) {
  const t = useTranslations("finance.journals.reverse");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(isoToday());
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => reverseJournal(id, { reason, date }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference })}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={160} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Field label={t("date")}>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
