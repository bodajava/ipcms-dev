"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  approveExpense,
  createExpense,
  getBranches,
  getCampaigns,
  getTreasuryOptions,
  payExpense,
  rejectExpense,
  uploadExpenseReceipt,
  type ExpenseRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Mirrors ExpenseCategory in the schema. MATERIALS_PURCHASE stays in the
// enum for old rows, but new materials are bought on a supplier bill: a claim
// for them as well would count the same money twice.
const CATEGORIES = [
  "FUEL",
  "VEHICLE_MAINTENANCE",
  "EQUIPMENT",
  "SALARIES",
  "RENT",
  "UTILITIES",
  "LICENCES",
  "MARKETING",
  "OTHER",
] as const;

const NOT_PAID = "NOT_PAID";
const NONE = "NONE";

function invalidate(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ["expenses"] });
  queryClient.invalidateQueries({ queryKey: ["reports", "revenue-expenses"] });
  queryClient.invalidateQueries({ queryKey: ["finance"] });
}

/**
 * Submits an expense claim (§2, §17).
 *
 * Anyone can claim what they spent. It waits for someone else to approve it,
 * then finance pays it out. Finance recording a cost it has already paid can
 * name the account it came from, which approves and pays it in one step.
 */
export function NewExpenseDialog({
  campaign,
  triggerLabel,
}: {
  /** Recording spend on this campaign: the category is fixed to MARKETING. */
  campaign?: { id: string; name: string };
  triggerLabel?: string;
} = {}) {
  const t = useTranslations("expenses.form");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayPay = can(user, "expenses.pay");

  const today = new Date().toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<string>(campaign ? "MARKETING" : "FUEL");
  const [campaignId, setCampaignId] = useState(campaign?.id ?? NONE);
  const [amount, setAmount] = useState("");
  const [incurredOn, setIncurredOn] = useState(today);
  const [description, setDescription] = useState("");
  const [reference, setReference] = useState("");
  const [payee, setPayee] = useState("");
  const [branchId, setBranchId] = useState(NONE);
  const [paidFrom, setPaidFrom] = useState(NOT_PAID);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });
  const pickCampaign = !campaign && category === "MARKETING" && can(user, "marketing.view");
  const { data: campaigns } = useQuery({
    queryKey: ["marketing", "campaigns", "picker"],
    queryFn: () => getCampaigns(1, {}, 100),
    enabled: open && pickCampaign,
  });
  const { data: treasury } = useQuery({
    queryKey: ["finance", "treasury-options"],
    queryFn: getTreasuryOptions,
    enabled: open && mayPay,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createExpense({
        category,
        amount: Number(amount),
        incurredOn: new Date(incurredOn).toISOString(),
        description,
        reference: reference || undefined,
        payee: payee || undefined,
        branchId: branchId === NONE ? undefined : branchId,
        receiptKey: receipt ?? undefined,
        paidFromId: paidFrom === NOT_PAID ? undefined : paidFrom,
        campaignId: category === "MARKETING" && campaignId !== NONE ? campaignId : undefined,
      }),
    onSuccess: () => {
      invalidate(queryClient);
      queryClient.invalidateQueries({ queryKey: ["marketing"] });
      if (!campaign) setCampaignId(NONE);
      setOpen(false);
      setAmount("");
      setDescription("");
      setReference("");
      setPayee("");
      setReceipt(null);
      setPaidFrom(NOT_PAID);
      setIncurredOn(today);
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "expenses.submit")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={triggerLabel ?? t("trigger")}
      title={campaign ? t("campaignTitle", { name: campaign.name }) : t("title")}
      description={t("materialsNote")}
      isPending={mutation.isPending || uploading}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        const value = Number(amount);
        if (!value || value <= 0) return setError(t("validation.amount"));
        if (description.trim().length < 3) return setError(t("validation.description"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("category")}>
          <Select value={category} onValueChange={setCategory} disabled={!!campaign}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {t(`categories.${c}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("amount")}>
          <Input
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
      </div>

      {pickCampaign ? (
        <Field label={t("campaign")}>
          <Select value={campaignId} onValueChange={setCampaignId}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("campaignNone")}</SelectItem>
              {campaigns?.items.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}

      <Field label={t("incurredOn")}>
        <Input
          type="date"
          value={incurredOn}
          max={today}
          onChange={(e) => setIncurredOn(e.target.value)}
        />
      </Field>

      <Field label={t("description")}>
        <Input
          value={description}
          placeholder={t("descriptionHint")}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>

      <Field label={t("reference")}>
        <Input
          value={reference}
          placeholder={t("referenceHint")}
          onChange={(e) => setReference(e.target.value)}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("payee")}>
          <Input value={payee} placeholder={t("payeeHint")} onChange={(e) => setPayee(e.target.value)} />
        </Field>
        <Field label={t("branch")}>
          <Select value={branchId} onValueChange={setBranchId}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t("branchNone")}</SelectItem>
              {branches?.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {locale === "ar" ? b.nameAr : b.nameEn}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Field label={t("receipt")}>
        <Input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setUploading(true);
            setError(null);
            try {
              const uploaded = await uploadExpenseReceipt(file);
              setReceipt(uploaded.key);
            } catch {
              setReceipt(null);
              setError(t("receiptError"));
            } finally {
              setUploading(false);
            }
          }}
        />
        {uploading ? (
          <span className="text-xs text-muted-foreground">{t("receiptUploading")}</span>
        ) : receipt ? (
          <span className="text-xs text-muted-foreground">{t("receiptAttached")}</span>
        ) : null}
      </Field>

      {mayPay ? (
        <Field label={t("paidFrom")}>
          <Select value={paidFrom} onValueChange={setPaidFrom}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOT_PAID}>{t("paidFromNone")}</SelectItem>
              {treasury?.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}
    </FormDialog>
  );
}

export function RejectExpenseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseRow;
  onClose: () => void;
}) {
  const t = useTranslations("expenses.reject");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => rejectExpense(expense.id, reason),
    onSuccess: () => {
      invalidate(queryClient);
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title")}
      description={t("description", { description: expense.description })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(t("validation.reason"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={191} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export function PayExpenseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseRow;
  onClose: () => void;
}) {
  const t = useTranslations("expenses.pay");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [treasuryId, setTreasuryId] = useState("");
  const [paidAt, setPaidAt] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const { data: treasury } = useQuery({
    queryKey: ["finance", "treasury-options"],
    queryFn: getTreasuryOptions,
  });
  const mutation = useMutation({
    mutationFn: () => payExpense(expense.id, { treasuryAccountId: treasuryId, paidAt }),
    onSuccess: () => {
      invalidate(queryClient);
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
    Number(expense.amount),
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title")}
      description={t("description", { description: expense.description, amount })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (!treasuryId) return setError(t("validation.treasury"));
        mutation.mutate();
      }}
    >
      <Field label={t("treasury")}>
        <Select value={treasuryId} onValueChange={setTreasuryId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder="—" />
          </SelectTrigger>
          <SelectContent>
            {treasury?.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.code} · {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("paidAt")}>
        <Input type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Approve straight from the row: there is nothing to fill in. */
export function useApproveExpense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => approveExpense(id),
    onSuccess: () => invalidate(queryClient),
  });
}
