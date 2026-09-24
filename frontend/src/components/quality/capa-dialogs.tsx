"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  cancelCorrectiveAction,
  completeCorrectiveAction,
  createCorrectiveAction,
  getQualityOwners,
  uploadQualityEvidence,
  verifyCorrectiveAction,
  type CorrectiveActionRow,
  type UploadedPhoto,
} from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PhotoCapture } from "@/components/field/photo-capture";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CAPA_KINDS, NONE } from "@/components/quality/quality-ui";

export function useInvalidateQuality() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["quality"] });
}

const todayInput = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Owner picker: any active user can own an action. */
export function OwnerSelect({ value, onChange, none }: { value: string; onChange: (v: string) => void; none?: string }) {
  const tRoles = useTranslations("staff.roles");
  const { data: owners } = useQuery({ queryKey: ["reference", "quality-owners"], queryFn: getQualityOwners });
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {none !== undefined ? <SelectItem value={NONE}>{none}</SelectItem> : null}
        {owners?.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.fullName} · {tRoles(o.role.name)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function NewCapaDialog({ ncrId, onClose }: { ncrId: string; onClose: () => void }) {
  const t = useTranslations("quality.capa.form");
  const tForms = useTranslations("forms");
  const tKind = useTranslations("capaKind");
  const invalidate = useInvalidateQuality();
  const [kind, setKind] = useState<string>("CORRECTIVE");
  const [description, setDescription] = useState("");
  const [ownerId, setOwnerId] = useState(NONE);
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () =>
      createCorrectiveAction(ncrId, {
        kind,
        description: description.trim(),
        ownerId,
        dueDate: new Date(`${dueDate}T00:00:00.000Z`).toISOString(),
      }),
    onSuccess: () => {
      invalidate();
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
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (description.trim().length < 5) return setError(t("validation.description"));
        if (ownerId === NONE) return setError(t("validation.owner"));
        if (!dueDate || dueDate < todayInput()) return setError(t("validation.dueDate"));
        mutation.mutate();
      }}
    >
      <Field label={t("kind")}>
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CAPA_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {tKind(k)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("description")}>
        <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("owner")}>
          <OwnerSelect value={ownerId} onChange={setOwnerId} none="—" />
        </Field>
        <Field label={t("dueDate")}>
          <Input type="date" min={todayInput()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

export function CompleteCapaDialog({ action, onClose }: { action: CorrectiveActionRow; onClose: () => void }) {
  const t = useTranslations("quality.capa.completeForm");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateQuality();
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () =>
      completeCorrectiveAction(action.id, {
        completionNote: note.trim(),
        evidenceUrls: photos.map((p) => p.key),
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference: action.reference })}
      description={action.description}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (note.trim().length < 5) return setError(t("validation"));
        mutation.mutate();
      }}
    >
      <Field label={t("note")}>
        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Field label={t("evidence")}>
        <PhotoCapture photos={photos} onChange={setPhotos} upload={uploadQualityEvidence} />
      </Field>
    </FormDialog>
  );
}

/** QA's effectiveness check. Rejecting sends the action back to its owner. */
export function VerifyCapaDialog({ action, onClose }: { action: CorrectiveActionRow; onClose: () => void }) {
  const t = useTranslations("quality.capa.verifyForm");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateQuality();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (accepted: boolean) => verifyCorrectiveAction(action.id, { accepted, note: note.trim() }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  const go = (accepted: boolean) => {
    setError(null);
    if (note.trim().length < 3) return setError(t("validation"));
    mutation.mutate(accepted);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title", { reference: action.reference })}</DialogTitle>
          <DialogDescription>{action.description}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          {action.completionNote ? (
            <div className="grid gap-0.5 text-sm">
              <span className="text-xs text-muted-foreground">{t("doneNote")}</span>
              <span>{action.completionNote}</span>
            </div>
          ) : null}
          {action.evidenceUrls.length ? (
            <div className="flex flex-wrap gap-2">
              {action.evidenceUrls.map((url) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={url} src={url} alt="" className="size-20 rounded-lg border object-cover" />
              ))}
            </div>
          ) : null}
          <Field label={t("note")}>
            <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {tForms("cancel")}
          </Button>
          <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => go(false)}>
            {t("rejected")}
          </Button>
          <Button type="button" disabled={mutation.isPending} onClick={() => go(true)}>
            {t("accepted")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CancelCapaDialog({ action, onClose }: { action: CorrectiveActionRow; onClose: () => void }) {
  const t = useTranslations("quality.capa.cancelForm");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateQuality();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => cancelCorrectiveAction(action.id, reason.trim()),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { reference: action.reference })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        if (reason.trim().length < 3) return setError(tForms("error"));
        mutation.mutate();
      }}
    >
      <Field label={t("reason")}>
        <Input value={reason} maxLength={191} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
