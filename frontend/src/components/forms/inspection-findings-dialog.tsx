"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  completeInspection,
  getInspection,
  getPestTypes,
  uploadInspectionPhoto,
  type InspectionRow,
  type UploadedPhoto,
} from "@/lib/api";
import { Field } from "@/components/forms/form-dialog";
import { PestMultiPicker } from "@/components/forms/pest-multi-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PhotoCapture } from "@/components/field/photo-capture";
import { SignaturePad, type SignatureMethod } from "@/components/field/signature-pad";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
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

const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

interface Finding {
  pestTypeId: string;
  severity: string;
  areaId: string;
  evidence: string;
  locationNote: string;
  photo: UploadedPhoto | null;
}
const emptyFinding: Finding = {
  pestTypeId: "",
  severity: "MEDIUM",
  areaId: "",
  evidence: "",
  locationNote: "",
  photo: null,
};

/**
 * Records what an inspection found and closes it (manual §4/§5).
 *
 * The findings drive the quote, the contract and the treatment plan, so this
 * refuses to submit an incomplete one: every row needs a pest type and a
 * severity before the inspection can be closed. The server replaces findings
 * wholesale in a transaction — a half-saved inspection would misstate the
 * site's risk.
 */
export function InspectionFindingsDialog({
  inspection,
  onClose,
}: {
  inspection: InspectionRow;
  onClose: () => void;
}) {
  const t = useTranslations("inspections.findings");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [findings, setFindings] = useState<Finding[]>([{ ...emptyFinding }]);
  const [overallSeverity, setOverallSeverity] = useState("MEDIUM");
  // §4 asks for three groups of contributing factor by name. One open box
  // let an inspector answer whichever came to mind and skip the rest.
  const [foodAndWater, setFoodAndWater] = useState("");
  const [entryPoints, setEntryPoints] = useState("");
  const [hygiene, setHygiene] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [previousTreatment, setPreviousTreatment] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The customer's optional acknowledgement, captured as the inspection closes.
  const { user } = useAuth();
  const maySign = can(user, "signatures.signInspection");
  const tSig = useTranslations("signatures");
  const [signature, setSignature] = useState<string | null>(null);
  const [signatureMethod, setSignatureMethod] = useState<SignatureMethod | undefined>();
  const [signerName, setSignerName] = useState("");
  const [signerTitle, setSignerTitle] = useState("");
  const [consent, setConsent] = useState(false);

  const { data: pestTypes } = useQuery({
    queryKey: ["pest-types"],
    queryFn: getPestTypes,
  });

  // Areas belong to the site, so they come from the inspection detail rather
  // than a global list — offering another site's areas would misplace a find.
  const { data: detail } = useQuery({
    queryKey: ["inspection", inspection.id],
    queryFn: () => getInspection(inspection.id),
  });
  const areas = detail?.site.areas ?? [];

  const mutation = useMutation({
    mutationFn: () =>
      completeInspection(inspection.id, {
        overallSeverity,
        foodAndWaterSources: foodAndWater || undefined,
        entryPoints: entryPoints || undefined,
        hygieneAndStorage: hygiene || undefined,
        recommendations: recommendations || undefined,
        previousTreatment: previousTreatment || undefined,
        notes: notes || undefined,
        // The key is what gets stored, not the URL: the bucket is private and
        // the URL the upload handed back is a signature that expires within
        // the hour. The server signs a fresh one whenever the photo is read.
        photoUrls: photos.map((photo) => photo.key),
        ...(signature
          ? {
              customerSignature: signature,
              customerSignerName: signerName.trim(),
              customerSignerTitle: signerTitle.trim() || undefined,
              signatureMethod,
            }
          : {}),
        findings: findings.map((f) => ({
          pestTypeId: f.pestTypeId,
          severity: f.severity,
          areaId: f.areaId || undefined,
          evidence: f.evidence || undefined,
          locationNote: f.locationNote || undefined,
          photoUrl: f.photo?.key,
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["inspections"] });
      queryClient.invalidateQueries({ queryKey: ["report", "inspection", inspection.id] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  const update = (i: number, patch: Partial<Finding>) =>
    setFindings((rows) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const incomplete = findings.some((f) => !f.pestTypeId || !f.severity);

  const selectedPests = new Set(findings.map((f) => f.pestTypeId).filter(Boolean));

  // A row nobody has filled in beyond picking the pest: safe to drop when the
  // pest is unticked. A row with a note, area or photo is kept so an
  // accidental click cannot throw an inspector's work away.
  const isPristine = (f: Finding) =>
    !f.evidence && !f.locationNote && !f.areaId && !f.photo;

  const togglePest = (pestTypeId: string, checked: boolean) =>
    setFindings((rows) => {
      if (checked) {
        if (rows.some((r) => r.pestTypeId === pestTypeId)) return rows;
        // Reuse the blank starter row rather than leaving an empty one behind.
        const blank = rows.findIndex((r) => !r.pestTypeId && isPristine(r));
        if (blank >= 0) return rows.map((r, n) => (n === blank ? { ...r, pestTypeId } : r));
        return [...rows, { ...emptyFinding, pestTypeId }];
      }
      const kept = rows.filter((r) => r.pestTypeId !== pestTypeId || !isPristine(r));
      return kept.length ? kept : [{ ...emptyFinding }];
    });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (incomplete) {
              setError(t("incomplete"));
              return;
            }
            if (signature && signerName.trim().length < 2) {
              setError(tSig("errors.signerName"));
              return;
            }
            if (signature && !consent) {
              setError(tSig("errors.consent"));
              return;
            }
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {inspection.reference} — {inspection.site.name}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-3">
              <span className="text-sm font-medium">{t("findingsLabel")}</span>
              <PestMultiPicker pests={pestTypes} selected={selectedPests} onToggle={togglePest} />
              {findings.map((f, i) => (
                <div key={i} className="grid gap-2 rounded-md border p-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Select
                      value={f.pestTypeId}
                      onValueChange={(v) => update(i, { pestTypeId: v })}
                    >
                      <SelectTrigger aria-label={t("pestType")}>
                        <SelectValue placeholder={t("pestType")} />
                      </SelectTrigger>
                      <SelectContent>
                        {pestTypes?.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {locale === "ar" ? p.nameAr : p.nameEn}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={f.severity}
                      onValueChange={(v) => update(i, { severity: v })}
                    >
                      <SelectTrigger aria-label={t("severity")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SEVERITIES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(`severities.${s}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {areas.length > 0 && (
                      <Select
                        value={f.areaId}
                        onValueChange={(v) => update(i, { areaId: v })}
                      >
                        <SelectTrigger aria-label={t("area")}>
                          <SelectValue placeholder={t("area")} />
                        </SelectTrigger>
                        <SelectContent>
                          {areas.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    <Input
                      value={f.locationNote}
                      onChange={(e) => update(i, { locationNote: e.target.value })}
                      placeholder={t("locationNote")}
                    />
                  </div>
                  <div className="flex items-start gap-2">
                    <Input
                      value={f.evidence}
                      onChange={(e) => update(i, { evidence: e.target.value })}
                      placeholder={t("evidence")}
                    />
                    {findings.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("removeFinding")}
                        onClick={() =>
                          setFindings((rows) => rows.filter((_, n) => n !== i))
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                  <Field label={t("findingPhoto")}>
                    <PhotoCapture
                      photos={f.photo ? [f.photo] : []}
                      upload={uploadInspectionPhoto}
                      onChange={(next) => update(i, { photo: next.at(-1) ?? null })}
                    />
                  </Field>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={() => setFindings((rows) => [...rows, { ...emptyFinding }])}
              >
                <Plus className="size-4" />
                {t("addFinding")}
              </Button>
            </div>

            <Field label={t("overallSeverity")}>
              <Select value={overallSeverity} onValueChange={setOverallSeverity}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SEVERITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`severities.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label={t("foodAndWater")}>
              <Textarea
                value={foodAndWater}
                onChange={(e) => setFoodAndWater(e.target.value)}
                rows={2}
                placeholder={t("foodAndWaterHint")}
              />
            </Field>

            <Field label={t("entryPoints")}>
              <Textarea
                value={entryPoints}
                onChange={(e) => setEntryPoints(e.target.value)}
                rows={2}
                placeholder={t("entryPointsHint")}
              />
            </Field>

            <Field label={t("hygiene")}>
              <Textarea
                value={hygiene}
                onChange={(e) => setHygiene(e.target.value)}
                rows={2}
                placeholder={t("hygieneHint")}
              />
            </Field>

            <Field label={t("recommendations")}>
              <Textarea
                value={recommendations}
                onChange={(e) => setRecommendations(e.target.value)}
                rows={2}
                placeholder={t("recommendationsHint")}
              />
            </Field>

            <Field label={t("previousTreatment")}>
              <Textarea
                value={previousTreatment}
                onChange={(event) => setPreviousTreatment(event.target.value)}
                rows={2}
                placeholder={t("previousTreatmentHint")}
              />
            </Field>

            <Field label={t("sitePhotos")}>
              <PhotoCapture
                photos={photos}
                upload={uploadInspectionPhoto}
                onChange={setPhotos}
              />
            </Field>

            <Field label={t("notes")}>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={2}
                placeholder={t("notesHint")}
              />
            </Field>

            {maySign ? (
              <section className="grid gap-2 rounded-lg border p-3">
                <h3 className="text-sm font-medium">{t("customerAck")}</h3>
                <p className="text-xs text-muted-foreground">{t("customerAckHint")}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    value={signerName}
                    onChange={(e) => setSignerName(e.target.value)}
                    placeholder={tSig("signerName")}
                    aria-label={tSig("signerName")}
                    maxLength={120}
                    autoComplete="off"
                  />
                  <Input
                    value={signerTitle}
                    onChange={(e) => setSignerTitle(e.target.value)}
                    placeholder={tSig("signerTitle")}
                    aria-label={tSig("signerTitle")}
                    maxLength={120}
                    autoComplete="off"
                  />
                </div>
                <SignaturePad
                  value={signature}
                  onChange={(dataUrl, meta) => {
                    setSignature(dataUrl);
                    setSignatureMethod(meta?.method);
                  }}
                />
                <label className="flex items-start gap-3 text-sm">
                  <Checkbox className="mt-0.5" checked={consent} onCheckedChange={(v) => setConsent(v === true)} />
                  <span>{tSig("consent.INSPECTION")}</span>
                </label>
              </section>
            ) : null}
          </div>

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={mutation.isPending}
            >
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
