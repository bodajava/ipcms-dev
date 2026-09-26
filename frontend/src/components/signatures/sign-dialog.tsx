"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  ApiError,
  createSignature,
  type SignatureParty,
  type SignatureSubject,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { SignaturePad, type SignatureMethod } from "@/components/field/signature-pad";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const STAFF: SignatureParty[] = ["COMPANY", "INSPECTOR", "TECHNICIAN"];

/**
 * Captures one party's signature on a contract, an inspection or a work
 * order. The customer types their name; a staff signer is named from their
 * own account (the server ignores anything else). The signer ticks the
 * acknowledgement for that kind of document before the signature is saved.
 */
export function SignDialog({
  subject,
  subjectId,
  party,
  defaultSignerName,
  defaultSignerTitle,
  summary,
  onClose,
  invalidate = [],
}: {
  subject: SignatureSubject;
  subjectId: string;
  party: SignatureParty;
  defaultSignerName?: string | null;
  defaultSignerTitle?: string | null;
  /** What is being signed, shown above the pad. */
  summary?: React.ReactNode;
  onClose: () => void;
  /** Extra query keys to refresh once signed. */
  invalidate?: unknown[][];
}) {
  const t = useTranslations("signatures");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const staff = STAFF.includes(party);
  const [name, setName] = useState(defaultSignerName ?? "");
  const [title, setTitle] = useState(defaultSignerTitle ?? "");
  const [image, setImage] = useState<string | null>(null);
  const [method, setMethod] = useState<SignatureMethod | undefined>();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      createSignature({
        subject,
        subjectId,
        party,
        imageDataUrl: image!,
        signerName: staff ? undefined : name.trim(),
        signerTitle: title.trim() || undefined,
        method,
        consent,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["signatures", subject, subjectId] });
      for (const key of invalidate) queryClient.invalidateQueries({ queryKey: key });
      onClose();
    },
    onError: (err) =>
      setError(err instanceof ApiError && err.status === 409 ? t("errors.conflict") : t("errors.failed")),
  });

  function submit() {
    setError(null);
    if (!staff && name.trim().length < 2) return setError(t("errors.signerName"));
    if (!image) return setError(t("errors.empty"));
    if (!consent) return setError(t("errors.consent"));
    mutation.mutate();
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t("signAs", { party: t(`parties.${party}`) })}</DialogTitle>
            <DialogDescription>{t("legal")}</DialogDescription>
          </DialogHeader>

          {summary ? <div className="rounded-md border bg-muted/40 p-3 text-sm">{summary}</div> : null}

          {staff ? (
            <p className="text-sm text-muted-foreground">{t("staffSigner", { name: user?.fullName ?? "" })}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="signer-name">{t("signerName")}</Label>
                <Input id="signer-name" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="signer-title">{t("signerTitle")}</Label>
                <Input id="signer-title" value={title} maxLength={120} autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
              </div>
            </div>
          )}
          {staff ? (
            <div className="grid gap-1.5">
              <Label htmlFor="signer-title">{t("signerTitle")}</Label>
              <Input id="signer-title" value={title} maxLength={120} autoComplete="off" onChange={(e) => setTitle(e.target.value)} />
            </div>
          ) : null}

          <SignaturePad
            label={t("pad.label", { party: t(`parties.${party}`) })}
            // A staff party signs for themselves; only the customer is asked.
            hint={staff ? t("pad.hintSelf") : t("pad.hintCustomer")}
            value={image}
            onChange={(dataUrl, meta) => {
              setImage(dataUrl);
              setMethod(meta?.method);
            }}
          />

          <label className="flex items-start gap-3 text-sm">
            <Checkbox className="mt-0.5" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
            <span>{t(`consent.${subject}`)}</span>
          </label>

          {error ? <p className="text-sm text-destructive">{error}</p> : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
              {tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? tForms("saving") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
