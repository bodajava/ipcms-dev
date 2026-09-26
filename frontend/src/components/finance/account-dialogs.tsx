"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createLedgerAccount,
  getAccountLedger,
  updateLedgerAccount,
  type LedgerAccountRow,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { DocumentDialog, Figure } from "@/components/reports/document-dialog";
import { useJournalMemo } from "@/components/finance/journal-memo";
import {
  Amount,
  DateRange,
  isoToday,
  isoYearStart,
  useAccountName,
  useDate,
  useMoney,
} from "@/components/finance/finance-ui";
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

const TYPES = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] as const;
const TOP = "TOP";

/**
 * Create or edit a ledger account. A system account — one the posting rules
 * use — keeps its type and stays active; its name and code can change.
 */
export function AccountDialog({
  accounts,
  account,
  onClose,
}: {
  accounts: LedgerAccountRow[];
  account?: LedgerAccountRow;
  onClose?: () => void;
}) {
  const t = useTranslations("finance.accounts.form");
  const tType = useTranslations("finance.accountType");
  const tForms = useTranslations("forms");
  const name = useAccountName();
  const queryClient = useQueryClient();
  const editing = !!account;
  const [open, setOpen] = useState(editing);
  const [code, setCode] = useState(account?.code ?? "");
  const [nameAr, setNameAr] = useState(account?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(account?.nameEn ?? "");
  const [type, setType] = useState<string>(account?.type ?? "EXPENSE");
  const [parentId, setParentId] = useState(account?.parentId ?? TOP);
  const [isPostable, setIsPostable] = useState(account?.isPostable ?? true);
  const [isActive, setIsActive] = useState(account?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);
  const system = !!account?.systemKey;
  const headers = accounts.filter((a) => !a.isPostable && a.type === type && a.id !== account?.id);

  const close = () => {
    setOpen(false);
    setError(null);
    onClose?.();
  };

  const mutation = useMutation({
    mutationFn: () => {
      const body = {
        code: code.trim(),
        nameAr,
        nameEn,
        parentId: parentId === TOP ? undefined : parentId,
        isPostable,
      };
      return editing
        ? updateLedgerAccount(account.id, {
            ...body,
            ...(system ? {} : { type, isActive }),
          })
        : createLedgerAccount({ ...body, type });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["finance"] });
      close();
      setCode("");
      setNameAr("");
      setNameEn("");
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      triggerLabel={editing ? "" : t("trigger")}
      title={editing ? t("editTitle", { code: account.code }) : t("title")}
      description={system ? t("systemNote") : undefined}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!/^[0-9A-Za-z.-]{1,20}$/.test(code.trim())) return setError(t("validation.code"));
        if (nameAr.trim().length < 2 || nameEn.trim().length < 2) return setError(t("validation.name"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("code")}>
          <Input dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t("type")}>
          <Select
            value={type}
            disabled={system}
            onValueChange={(v) => {
              setType(v);
              setParentId(TOP);
            }}
          >
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TYPES.map((k) => (
                <SelectItem key={k} value={k}>
                  {tType(k)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t("nameAr")}>
        <Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
      </Field>
      <Field label={t("nameEn")}>
        <Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
      </Field>
      <Field label={t("parent")}>
        <Select value={parentId} onValueChange={setParentId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TOP}>{t("parentNone")}</SelectItem>
            {headers.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.code} · {name(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={isPostable}
          onChange={(e) => setIsPostable(e.target.checked)}
        />
        {t("isPostable")}
      </label>
      {editing && !system ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          {t("isActive")}
        </label>
      ) : null}
    </FormDialog>
  );
}

export function AccountLedgerDialog({
  account,
  onClose,
}: {
  account: LedgerAccountRow;
  onClose: () => void;
}) {
  const t = useTranslations("finance");
  const name = useAccountName();
  const money = useMoney();
  const date = useDate();
  const [from, setFrom] = useState(isoYearStart());
  const [to, setTo] = useState(isoToday());
  const { data, isLoading, error } = useQuery({
    queryKey: ["finance", "ledger", account.id, from, to],
    queryFn: () => getAccountLedger(account.id, from, to),
  });
  const title = t("accounts.ledger.title", { code: account.code, name: name(account) });
  const memo = useJournalMemo();

  return (
    <DocumentDialog
      title={title}
      subtitle={`${from} → ${to}`}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`ledger-${account.code}`}
      pdf={
        data
          ? {
              title,
              subtitle: `${from} → ${to}`,
              summary: [
                { label: t("common.opening"), value: money(data.opening) },
                { label: t("common.closing"), value: money(data.closing) },
              ],
              columns: [
                { key: "date", label: t("common.date") },
                { key: "reference", label: t("common.reference") },
                { key: "memo", label: t("common.memo") },
                { key: "debit", label: t("common.debit") },
                { key: "credit", label: t("common.credit") },
                { key: "balance", label: t("common.balance") },
              ],
              rows: data.lines.map((l) => ({
                date: date(l.entry.date),
                reference: l.entry.reference,
                memo: l.description || memo(l.entry),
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
          <div className="grid grid-cols-2 gap-4">
            <Figure label={t("common.opening")} value={money(data.opening)} />
            <Figure label={t("common.closing")} value={money(data.closing)} />
          </div>
          {data.lines.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("common.date")}</TableHead>
                    <TableHead>{t("common.memo")}</TableHead>
                    <TableHead className="text-end">{t("common.debit")}</TableHead>
                    <TableHead className="text-end">{t("common.credit")}</TableHead>
                    <TableHead className="text-end">{t("common.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-nowrap tabular-nums">{date(l.entry.date)}</TableCell>
                      <TableCell className="min-w-48">
                        <div className="text-sm">{l.description || memo(l.entry)}</div>
                        <div className="text-xs text-muted-foreground">
                          <bdi className="font-mono">{l.entry.reference}</bdi>
                          {l.customer ? ` · ${l.customer.name}` : ""}
                          {l.supplier ? ` · ${l.supplier.name}` : ""}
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
    </DocumentDialog>
  );
}
