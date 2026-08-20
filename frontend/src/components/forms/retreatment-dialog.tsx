"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createRetreatment,
  getVisits,
  type ComplaintRow,
} from "@/lib/api";
import { Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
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

/**
 * Books a re-treatment against the visit being redone (§14).
 *
 * Raised from the complaint rather than from a scheduling screen, because
 * that is where the need becomes apparent, and it keeps the link between the
 * complaint and the rework intact — which is what makes rework countable
 * instead of blending into routine work.
 *
 * The visit list is narrowed to the complaint's own site: a re-treatment
 * redoes a specific job, and the server rejects a complaint raised against a
 * different site anyway.
 */
export function RetreatmentDialog({
  complaint,
  onClose,
}: {
  complaint: ComplaintRow;
  onClose: () => void;
}) {
  const t = useTranslations("complaints.retreatment");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [visitId, setVisitId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: visits } = useQuery({
    queryKey: ["visits", "for-retreatment"],
    queryFn: () => getVisits(1),
  });

  // Only visits at this complaint's site, and only ones that were actually
  // carried out — there is nothing to redo about a visit that never happened.
  const candidates = (visits?.items ?? []).filter(
    (v) =>
      (!complaint.site || v.site?.id === complaint.site.id) &&
      v.status === "COMPLETED",
  );

  const mutation = useMutation({
    mutationFn: () =>
      createRetreatment({
        visitId,
        reason,
        complaintId: complaint.id,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["visits"] });
      queryClient.invalidateQueries({ queryKey: ["retreatments"] });
      onClose();
    },
    onError: (e: Error) => setError(e.message),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!visitId) return setError(t("validation.visit"));
            if (reason.trim().length < 5) return setError(t("validation.reason"));
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {complaint.reference} — {complaint.subject}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            {candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noVisits")}</p>
            ) : (
              <Field label={t("visit")}>
                <Select value={visitId} onValueChange={setVisitId}>
                  <SelectTrigger className="w-full min-w-0">
                    <SelectValue placeholder={t("visitPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.reference} ·{" "}
                        {new Date(v.scheduledAt).toLocaleDateString(locale, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            <Field label={t("reason")}>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full rounded-md border bg-transparent px-3 py-2 text-sm"
                placeholder={t("reasonHint")}
              />
            </Field>
          </div>

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tForms("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || candidates.length === 0}
            >
              {mutation.isPending ? tForms("saving") : t("book")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
