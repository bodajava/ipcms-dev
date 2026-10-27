"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Hand, Mouse, PenLine, PenTool, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  voidSignature,
  type SignatureParty,
  type SignatureSubject,
  type SignatureView,
} from "@/lib/api";
import { can, type PermissionKey } from "@/lib/permissions";
import { useAuth } from "@/components/auth-provider";
import { SignDialog } from "@/components/signatures/sign-dialog";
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

const METHOD_ICON = { PEN: PenTool, TOUCH: Hand, MOUSE: Mouse } as const;

const SIGN_KEY: Record<SignatureSubject, PermissionKey> = {
  CONTRACT: "signatures.signContract",
  INSPECTION: "signatures.signInspection",
  WORK_ORDER: "signatures.signWorkOrder",
  QUOTE: "signatures.signQuote",
};

/**
 * The signatures on a document: one card per expected party, with the drawn
 * image on a white panel (dark ink stays legible in dark mode), who signed
 * and when, and how. A missing party shows as awaiting, with a Sign button
 * for those allowed to capture it.
 */
export function SignatureBlock({
  subject,
  subjectId,
  signatures,
  expectedParties,
  signable = true,
  defaultSignerName,
  defaultSignerTitle,
  summary,
  invalidate = [],
}: {
  subject: SignatureSubject;
  subjectId: string;
  signatures: SignatureView[] | undefined;
  expectedParties: SignatureParty[];
  /** False when the record is not in a state that can be signed. */
  signable?: boolean;
  defaultSignerName?: string | null;
  defaultSignerTitle?: string | null;
  summary?: React.ReactNode;
  invalidate?: unknown[][];
}) {
  const t = useTranslations("signatures");
  const locale = useLocale();
  const { user } = useAuth();
  const [signing, setSigning] = useState<SignatureParty | null>(null);
  const [voiding, setVoiding] = useState<SignatureView | null>(null);
  const mayVoid = can(user, "signatures.void");
  const maySign = signable && can(user, SIGN_KEY[subject]);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const active = (signatures ?? []).filter((s) => !s.voidedAt);
  const parties = [...expectedParties, ...active.map((s) => s.party).filter((p) => !expectedParties.includes(p))];

  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {parties.map((party) => {
          const sig = active.find((s) => s.party === party);
          if (!sig)
            return (
              <div
                key={party}
                className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-center"
              >
                <span className="text-xs font-medium text-muted-foreground">{t(`parties.${party}`)}</span>
                <span className="text-sm text-muted-foreground">{t("awaiting")}</span>
                {maySign ? (
                  <Button type="button" size="sm" onClick={() => setSigning(party)}>
                    <PenLine className="size-4" />
                    {t("sign")}
                  </Button>
                ) : null}
              </div>
            );
          const Icon = sig.method ? METHOD_ICON[sig.method] : null;
          return (
            <div key={sig.id} className="grid gap-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">{t(`parties.${party}`)}</span>
                {sig.contentChanged ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                    <TriangleAlert className="size-3" />
                    {t("contentChanged")}
                  </span>
                ) : null}
              </div>
              <div className="flex h-24 items-center justify-center rounded-md bg-white p-1">
                {sig.imageDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an inline data URL, not a remote image
                  <img src={sig.imageDataUrl} alt={sig.signerName} className="max-h-full max-w-full object-contain" />
                ) : null}
              </div>
              <div className="grid gap-0.5 text-sm">
                <span className="font-medium">
                  {sig.signerName}
                  {sig.signerTitle ? <span className="text-muted-foreground"> · {sig.signerTitle}</span> : null}
                </span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {Icon ? <Icon className="size-3" aria-label={t(`method.${sig.method!}`)} /> : null}
                  {t("signedAt", { at: dateTime.format(new Date(sig.signedAt)) })}
                </span>
                {sig.capturedBy.id !== sig.signerUser?.id ? (
                  <span className="text-xs text-muted-foreground">{t("capturedBy", { name: sig.capturedBy.fullName })}</span>
                ) : null}
              </div>
              {mayVoid ? (
                <div className="flex justify-end">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setVoiding(sig)}>
                    {t("void")}
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {signing ? (
        <SignDialog
          subject={subject}
          subjectId={subjectId}
          party={signing}
          defaultSignerName={signing === "CUSTOMER" ? defaultSignerName : undefined}
          defaultSignerTitle={signing === "CUSTOMER" ? defaultSignerTitle : undefined}
          summary={summary}
          invalidate={invalidate}
          onClose={() => setSigning(null)}
        />
      ) : null}
      {voiding ? (
        <VoidSignatureDialog signature={voiding} invalidate={invalidate} onClose={() => setVoiding(null)} />
      ) : null}
    </section>
  );
}

function VoidSignatureDialog({
  signature,
  invalidate,
  onClose,
}: {
  signature: SignatureView;
  invalidate: unknown[][];
  onClose: () => void;
}) {
  const t = useTranslations("signatures");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const mutation = useMutation({
    mutationFn: () => voidSignature(signature.id, reason.trim()),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["signatures"] });
      for (const key of invalidate) queryClient.invalidateQueries({ queryKey: key });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length >= 3) mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("voidTitle")}</DialogTitle>
            <DialogDescription>{t("voidHint")}</DialogDescription>
          </DialogHeader>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("voidReason")}
            aria-label={t("voidReason")}
            maxLength={180}
          />
          {mutation.isError ? <p className="text-sm text-destructive">{tForms("error")}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
              {tForms("cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={mutation.isPending || reason.trim().length < 3}>
              {t("void")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
