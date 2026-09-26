"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import {
  ApiError,
  approveExpense,
  createExpense,
  getBranches,
  getCampaigns,
  getTreasuryOptions,
  payExpense,
  rejectExpense,
  updateExpense,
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
  // The reports center (expense analysis, revenue vs expenses).
  queryClient.invalidateQueries({ queryKey: ["reports", "center"] });
  queryClient.invalidateQueries({ queryKey: ["finance"] });
}

/** The fields a claim is made of, shared by the new and the edit dialog. */
interface ExpenseDraft {
  category: string;
  campaignId: string;
  amount: string;
  /** yyyy-mm-dd */
  incurredOn: string;
  description: string;
  reference: string;
  payee: string;
  branchId: string;
  /** Storage key of a receipt uploaded in this dialog, if any. */
  receipt: string | null;
}

const isoToday = () => new Date().toISOString().slice(0, 10);

const blankDraft = (campaign?: { id: string }): ExpenseDraft => ({
  category: campaign ? "MARKETING" : "FUEL",
  campaignId: campaign?.id ?? NONE,
  amount: "",
  incurredOn: isoToday(),
  description: "",
  reference: "",
  payee: "",
  branchId: NONE,
  receipt: null,
});

/** The claim as it stands, to edit it. */
const draftOf = (expense: ExpenseRow): ExpenseDraft => ({
  // A legacy category that is no longer offered (materials) has to be
  // picked again: the server refuses it on a new or revised claim.
  category: (CATEGORIES as readonly string[]).includes(expense.category) ? expense.category : "",
  campaignId: expense.campaignId ?? expense.campaign?.id ?? NONE,
  amount: String(Number(expense.amount)),
  // Stored as midnight UTC of the chosen day, as the form sends it.
  incurredOn: expense.incurredOn.slice(0, 10),
  description: expense.description,
  reference: expense.reference ?? "",
  payee: expense.payee ?? "",
  branchId: expense.branchId ?? expense.branch?.id ?? NONE,
  receipt: null,
});

type Translate = ReturnType<typeof useTranslations>;

/** Client-side checks shared by both dialogs; the server checks again. */
function draftError(draft: ExpenseDraft, t: Translate): string | null {
  const value = Number(draft.amount);
  if (!draft.category) return t("validation.category");
  if (!value || value <= 0) return t("validation.amount");
  if (draft.description.trim().length < 3) return t("validation.description");
  return null;
}

function ExpenseFields({
  draft,
  patch,
  open,
  lockedCampaign,
  hadReceipt,
  uploading,
  setUploading,
  setError,
}: {
  draft: ExpenseDraft;
  patch: (p: Partial<ExpenseDraft>) => void;
  open: boolean;
  /** Recording spend on one campaign: the category is fixed to MARKETING. */
  lockedCampaign: boolean;
  /** Editing a claim that already has a receipt: a new one replaces it. */
  hadReceipt?: boolean;
  uploading: boolean;
  setUploading: (v: boolean) => void;
  setError: (v: string | null) => void;
}) {
  const t = useTranslations("expenses.form");
  const locale = useLocale();
  const { user } = useAuth();
  const today = isoToday();

  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });
  const pickCampaign = !lockedCampaign && draft.category === "MARKETING" && can(user, "marketing.view");
  const { data: campaigns } = useQuery({
    queryKey: ["marketing", "campaigns", "picker"],
    queryFn: () => getCampaigns(1, {}, 100),
    enabled: open && pickCampaign,
  });

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("category")}>
          <Select value={draft.category} onValueChange={(category) => patch({ category })} disabled={lockedCampaign}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue placeholder="—" />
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
            value={draft.amount}
            onChange={(e) => patch({ amount: e.target.value })}
          />
        </Field>
      </div>

      {pickCampaign ? (
        <Field label={t("campaign")}>
          <Select value={draft.campaignId} onValueChange={(campaignId) => patch({ campaignId })}>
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
          value={draft.incurredOn}
          max={today}
          onChange={(e) => patch({ incurredOn: e.target.value })}
        />
      </Field>

      <Field label={t("description")}>
        <Input
          value={draft.description}
          placeholder={t("descriptionHint")}
          onChange={(e) => patch({ description: e.target.value })}
        />
      </Field>

      <Field label={t("reference")}>
        <Input
          value={draft.reference}
          placeholder={t("referenceHint")}
          onChange={(e) => patch({ reference: e.target.value })}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("payee")}>
          <Input value={draft.payee} placeholder={t("payeeHint")} onChange={(e) => patch({ payee: e.target.value })} />
        </Field>
        <Field label={t("branch")}>
          <Select value={draft.branchId} onValueChange={(branchId) => patch({ branchId })}>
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
              patch({ receipt: uploaded.key });
            } catch {
              patch({ receipt: null });
              setError(t("receiptError"));
            } finally {
              setUploading(false);
            }
          }}
        />
        {uploading ? (
          <span className="text-xs text-muted-foreground">{t("receiptUploading")}</span>
        ) : draft.receipt ? (
          <span className="text-xs text-muted-foreground">{t("receiptAttached")}</span>
        ) : hadReceipt ? (
          <span className="text-xs text-muted-foreground">{t("receiptKept")}</span>
        ) : null}
      </Field>
    </>
  );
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
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayPay = can(user, "expenses.pay");

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ExpenseDraft>(() => blankDraft(campaign));
  const [paidFrom, setPaidFrom] = useState(NOT_PAID);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<ExpenseDraft>) => setDraft((d) => ({ ...d, ...p }));

  const { data: treasury } = useQuery({
    queryKey: ["finance", "treasury-options"],
    queryFn: getTreasuryOptions,
    enabled: open && mayPay,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createExpense({
        category: draft.category,
        amount: Number(draft.amount),
        incurredOn: new Date(draft.incurredOn).toISOString(),
        description: draft.description,
        reference: draft.reference || undefined,
        payee: draft.payee || undefined,
        branchId: draft.branchId === NONE ? undefined : draft.branchId,
        receiptKey: draft.receipt ?? undefined,
        paidFromId: paidFrom === NOT_PAID ? undefined : paidFrom,
        campaignId:
          draft.category === "MARKETING" && draft.campaignId !== NONE ? draft.campaignId : undefined,
      }),
    onSuccess: () => {
      invalidate(queryClient);
      queryClient.invalidateQueries({ queryKey: ["marketing"] });
      setOpen(false);
      // The category and branch carry over to the next claim; the rest
      // starts blank.
      setDraft((d) => ({
        ...blankDraft(campaign),
        category: d.category,
        branchId: d.branchId,
      }));
      setPaidFrom(NOT_PAID);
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
        const invalid = draftError(draft, t);
        if (invalid) return setError(invalid);
        mutation.mutate();
      }}
    >
      <ExpenseFields
        draft={draft}
        patch={patch}
        open={open}
        lockedCampaign={!!campaign}
        uploading={uploading}
        setUploading={setUploading}
        setError={setError}
      />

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

/**
 * The submitter revises a claim still waiting for approval, or corrects a
 * rejected one and resubmits it (PATCH /expenses/:id). Either way it goes
 * back to the approval queue with the rejection cleared. Only the person who
 * recorded the claim can do this; the server checks that too.
 */
export function EditExpenseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseRow;
  onClose: () => void;
}) {
  const t = useTranslations("expenses.form");
  const tEdit = useTranslations("expenses.edit");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const rejected = expense.status === "REJECTED";
  const [draft, setDraft] = useState<ExpenseDraft>(() => draftOf(expense));
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<ExpenseDraft>) => setDraft((d) => ({ ...d, ...p }));
  // Without the campaign picker (no marketing access) the campaign the claim
  // already names is left as it is, unless the category stops being
  // marketing, which the server would refuse with a campaign attached.
  const seesCampaigns = can(user, "marketing.view");

  const mutation = useMutation({
    mutationFn: () =>
      updateExpense(expense.id, {
        category: draft.category,
        amount: Number(draft.amount),
        incurredOn: new Date(draft.incurredOn).toISOString(),
        description: draft.description.trim(),
        reference: draft.reference.trim() || null,
        payee: draft.payee.trim() || null,
        branchId: draft.branchId === NONE ? null : draft.branchId,
        receiptKey: draft.receipt ?? undefined,
        campaignId:
          draft.category !== "MARKETING"
            ? null
            : seesCampaigns
              ? draft.campaignId === NONE
                ? null
                : draft.campaignId
              : undefined,
      }),
    onSuccess: () => {
      invalidate(queryClient);
      queryClient.invalidateQueries({ queryKey: ["marketing"] });
      toast.success(rejected ? tEdit("resubmitted") : tEdit("saved"));
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={rejected ? tEdit("resubmitTitle") : tEdit("title")}
      description={
        rejected && expense.rejectedReason
          ? tEdit("rejectedBecause", { reason: expense.rejectedReason })
          : tEdit("description")
      }
      isPending={mutation.isPending || uploading}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        const invalid = draftError(draft, t);
        if (invalid) return setError(invalid);
        mutation.mutate();
      }}
    >
      <ExpenseFields
        draft={draft}
        patch={patch}
        open
        lockedCampaign={false}
        hadReceipt={!!expense.receiptUrl}
        uploading={uploading}
        setUploading={setUploading}
        setError={setError}
      />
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

/**
 * Approve straight from the row: there is nothing to fill in. With no dialog
 * to hold an error line, the outcome is a toast — a refusal used to leave the
 * row unchanged and the button looking broken.
 */
export function useApproveExpense() {
  const t = useTranslations("expenses.approve");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (expense: ExpenseRow) => approveExpense(expense.id),
    onSuccess: () => {
      invalidate(queryClient);
      toast.success(t("approved"));
    },
    onError: (err, expense) => {
      const status = err instanceof ApiError ? err.status : 0;
      toast.error(
        status === 403
          ? expense.aboveApprovalLimit
            ? t("errors.aboveLimit")
            : t("errors.forbidden")
          : status === 400 || status === 409
            ? t("errors.decided")
            : tForms("error"),
      );
      // Whatever changed under us (the claim was decided, the limit was
      // lowered) shows on the refreshed list.
      invalidate(queryClient);
    },
  });
}
