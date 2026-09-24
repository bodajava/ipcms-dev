"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  agreePlan,
  getTreatmentPlan,
  savePlan,
  type InspectionRow,
} from "@/lib/api";
import { Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// §6's seven categories, in the order the manual lists them.
const KINDS = [
  "CHEMICAL",
  "BAIT_AND_TRAPS",
  "MECHANICAL",
  "PROOFING",
  "SANITATION",
  "MONITORING",
  "FOLLOW_UP",
] as const;

import { OfficialPdfButton } from "@/components/reports/official-pdf-button";

interface Row {
  kind: string;
  owner: "COMPANY" | "CUSTOMER";
  description: string;
  frequency: string;
}
const emptyRow: Row = {
  kind: "CHEMICAL",
  owner: "COMPANY",
  description: "",
  frequency: "",
};

/**
 * The treatment plan for an inspection (§6).
 *
 * Every line carries who does it. That is the part a quote cannot express —
 * sealing a gap or covering waste overnight is the customer's to carry out,
 * and a plan that can only hold what the company sells is a spraying
 * schedule, not integrated pest management.
 */
export function TreatmentPlanDialog({
  inspection,
  onClose,
}: {
  inspection: InspectionRow;
  onClose: () => void;
}) {
  const t = useTranslations("inspections.plan");
  const tPlanPdf = useTranslations("inspections.plan.pdf");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();

  // Edits are held separately from the saved plan and the form is derived
  // from whichever exists. Copying the plan into state from an effect meant
  // the rows rendered blank first and were replaced a tick later, and a
  // Select that survives that swap keeps displaying the value it mounted
  // with — which is what left the first intervention's type empty.
  const [editedRows, setEditedRows] = useState<Row[] | null>(null);
  const [editedSummary, setEditedSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: plan, isLoading } = useQuery({
    queryKey: ["plan", inspection.id],
    queryFn: () => getTreatmentPlan(inspection.id),
  });

  const planRows: Row[] = plan
    ? plan.items.map((i) => ({
        kind: i.kind,
        owner: i.owner,
        description: i.description,
        frequency: i.frequency ?? "",
      }))
    : [{ ...emptyRow }];

  const rows = editedRows ?? planRows;
  const summary = editedSummary ?? plan?.summary ?? "";
  const setRows = (next: Row[] | ((prev: Row[]) => Row[])) =>
    setEditedRows(typeof next === "function" ? next(rows) : next);

  const save = useMutation({
    mutationFn: () =>
      savePlan(inspection.id, {
        summary: summary || undefined,
        items: rows.map((r) => ({
          kind: r.kind,
          owner: r.owner,
          description: r.description,
          frequency: r.frequency || undefined,
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["plan", inspection.id] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  const agree = useMutation({
    mutationFn: () => agreePlan(inspection.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["plan", inspection.id] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const companyCount = rows.filter((r) => r.owner === "COMPANY").length;
  const customerCount = rows.length - companyCount;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (rows.some((r) => r.description.trim().length < 3)) {
              return setError(t("validation.description"));
            }
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {inspection.reference} — {inspection.site.name}
              {plan?.agreedAt && ` · ${t("agreedOn", {
                date: new Date(plan.agreedAt).toLocaleDateString(locale),
              })}`}
            </DialogDescription>
          </DialogHeader>

          {isLoading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {tForms("saving")}
            </p>
          ) : (
            <div className="grid gap-4 py-4">
              <Field label={t("summary")}>
                <textarea
                  value={summary}
                  onChange={(e) => setEditedSummary(e.target.value)}
                  rows={2}
                  className="w-full rounded-md border bg-transparent px-3 py-2 text-sm"
                  placeholder={t("summaryHint")}
                />
              </Field>

              <div className="grid gap-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-medium">{t("interventions")}</span>
                  <span className="text-xs text-muted-foreground">
                    {t("split", { company: companyCount, customer: customerCount })}
                  </span>
                </div>

                {rows.map((row, i) => (
                  <div key={i} className="grid gap-2 rounded-lg border p-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Select
                        value={row.kind}
                        onValueChange={(v) => update(i, { kind: v })}
                      >
                        <SelectTrigger className="w-full min-w-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {KINDS.map((k) => (
                            <SelectItem key={k} value={k}>
                              {t(`kinds.${k}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select
                        value={row.owner}
                        onValueChange={(v) =>
                          update(i, { owner: v as Row["owner"] })
                        }
                      >
                        <SelectTrigger className="w-full min-w-0">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="COMPANY">
                            {t("owners.COMPANY")}
                          </SelectItem>
                          <SelectItem value="CUSTOMER">
                            {t("owners.CUSTOMER")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Input
                      value={row.description}
                      onChange={(e) => update(i, { description: e.target.value })}
                      placeholder={t("descriptionHint")}
                    />
                    <div className="flex items-center gap-2">
                      <Input
                        value={row.frequency}
                        onChange={(e) => update(i, { frequency: e.target.value })}
                        placeholder={t("frequencyHint")}
                      />
                      {rows.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("removeItem")}
                          onClick={() =>
                            setRows((rs) => rs.filter((_, n) => n !== i))
                          }
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  onClick={() => setRows((rs) => [...rs, { ...emptyRow }])}
                >
                  <Plus className="size-4" />
                  {t("addItem")}
                </Button>
              </div>
            </div>
          )}

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter className="gap-2">
            {plan ? (
              <OfficialPdfButton
                filename={`plan-${plan.reference}`}
                payload={{
                  title: `${t("title")} ${plan.reference}`,
                  subtitle: `${plan.inspection.customer.name} · ${plan.inspection.site.name} · ${plan.inspection.reference}`,
                  summary: [
                    {
                      label: tPlanPdf("agreed"),
                      value: plan.agreedAt ? new Date(plan.agreedAt).toLocaleDateString(locale) : tPlanPdf("notAgreed"),
                    },
                  ],
                  columns: [
                    { key: "kind", label: tPlanPdf("kind") },
                    { key: "owner", label: tPlanPdf("owner") },
                    { key: "pest", label: tPlanPdf("pest") },
                    { key: "description", label: tPlanPdf("description"), width: 3 },
                    { key: "frequency", label: tPlanPdf("frequency"), width: 1.4 },
                  ],
                  rows: plan.items.map((i) => ({
                    kind: t(`kinds.${i.kind}`),
                    owner: t(`owners.${i.owner}`),
                    pest: i.pestType ? (locale === "ar" ? i.pestType.nameAr : i.pestType.nameEn) : "",
                    description: i.description,
                    frequency: i.frequency,
                  })),
                  sections: plan.summary ? [{ title: t("summary"), body: plan.summary }] : [],
                }}
              />
            ) : null}
            <Button type="button" variant="outline" onClick={onClose}>
              {tForms("cancel")}
            </Button>
            {/* Only offered once a plan exists and has not already been
                agreed — there is nothing to agree to otherwise. */}
            {plan && !plan.agreedAt && (
              <Button
                type="button"
                variant="secondary"
                disabled={agree.isPending}
                onClick={() => agree.mutate()}
              >
                {t("markAgreed")}
              </Button>
            )}
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? tForms("saving") : t("savePlan")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
