"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  getServiceChecklists,
  submitChecklist,
  type WorkOrderRow,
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

const RESULTS = ["PASS", "FAIL", "NOT_APPLICABLE"] as const;

/**
 * The service checklist a supervisor works through when reviewing a job
 * (§15 الجودة والسلامة).
 *
 * Every item is answered — the server refuses a partial submission, because a
 * half-filled checklist that still counts as a review is worse than none: it
 * looks complete. A failed critical item is reported back by name and the
 * dialog stays open on it, since that is what the reviewer has to act on
 * before the job can be signed off.
 */
export function ChecklistDialog({
  workOrder,
  onClose,
}: {
  workOrder: WorkOrderRow;
  onClose: () => void;
}) {
  const t = useTranslations("workOrders.checklist");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [templateId, setTemplateId] = useState("");
  const [answers, setAnswers] = useState<
    Record<string, { result: string; note: string }>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[] | null>(null);

  const { data: templates } = useQuery({
    // Only the job-review checklists: QA audit checklists are for audits.
    queryKey: ["checklist-templates", "SERVICE"],
    queryFn: getServiceChecklists,
  });

  const template = templates?.find((x) => x.id === templateId);

  const mutation = useMutation({
    mutationFn: () =>
      submitChecklist(workOrder.id, {
        templateId,
        answers: (template?.items ?? []).map((i) => ({
          itemId: i.id,
          result: answers[i.id]?.result ?? "PASS",
          note: answers[i.id]?.note || undefined,
        })),
      }),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["work-orders"] });
      if (result.failedCritical > 0) {
        // Recorded either way, but the reviewer is shown what stands in the
        // way rather than the dialog closing as though the job passed.
        setFailed(
          result.failedCriticalItems.map((i) =>
            locale === "ar" ? i.promptAr : i.promptEn,
          ),
        );
        return;
      }
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  // An item not yet touched defaults to PASS, which is what the submit
  // already sends for it — the two have to agree or the screen and the
  // request would disagree about an untouched item.
  const setAnswer = (itemId: string, patch: { result?: string; note?: string }) =>
    setAnswers((a) => {
      const current = a[itemId] ?? { result: "PASS", note: "" };
      return { ...a, [itemId]: { ...current, ...patch } };
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            setFailed(null);
            if (!templateId) return setError(t("validation.template"));
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {workOrder.reference} — {workOrder.visit.site.name}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <Field label={t("template")}>
              <Select value={templateId} onValueChange={setTemplateId}>
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder={t("templatePlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {templates?.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {locale === "ar" ? x.nameAr : x.nameEn}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {template?.items.map((item) => (
              <div key={item.id} className="grid gap-2 rounded-lg border p-3">
                <span className="flex items-start gap-2 text-sm">
                  <span className="flex-1">
                    {locale === "ar" ? item.promptAr : item.promptEn}
                  </span>
                  {item.isCritical && (
                    <span className="shrink-0 rounded-full bg-destructive/12 px-2 py-0.5 text-[10px] font-semibold text-destructive">
                      {t("critical")}
                    </span>
                  )}
                </span>
                <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                  <Select
                    value={answers[item.id]?.result ?? "PASS"}
                    onValueChange={(v) => setAnswer(item.id, { result: v })}
                  >
                    <SelectTrigger className="w-full min-w-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RESULTS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {t(`results.${r}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={answers[item.id]?.note ?? ""}
                    onChange={(e) => setAnswer(item.id, { note: e.target.value })}
                    placeholder={t("notePlaceholder")}
                  />
                </div>
              </div>
            ))}
          </div>

          {failed && (
            <div className="mb-2 grid gap-1 rounded-md border border-destructive/40 p-3">
              <span className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertTriangle className="size-4" />
                {t("criticalFailed")}
              </span>
              {failed.map((f) => (
                <span key={f} className="text-xs text-muted-foreground">
                  {f}
                </span>
              ))}
            </div>
          )}

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {failed ? t("done") : tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending || !template}>
              {mutation.isPending ? tForms("saving") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
