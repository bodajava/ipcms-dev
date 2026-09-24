"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  closeIncident,
  createIncident,
  getSites,
  type IncidentRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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

const KINDS = [
  "INJURY",
  "CHEMICAL_EXPOSURE",
  "SPILL",
  "VEHICLE",
  "EQUIPMENT_FAILURE",
  "NEAR_MISS",
  "OTHER",
] as const;
const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;

/**
 * Reporting a safety incident (§15).
 *
 * Open to everyone in the field, not just quality staff: a register only the
 * office can write to is a register that goes quiet. Near misses are on the
 * list for the same reason — they are the ones worth catching.
 */
export function NewIncidentDialog() {
  const t = useTranslations("quality.form");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<string>("NEAR_MISS");
  const [severity, setSeverity] = useState<string>("LOW");
  const [occurredAt, setOccurredAt] = useState(today);
  const [location, setLocation] = useState("");
  const [siteId, setSiteId] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: sites } = useQuery({
    queryKey: ["sites", "for-picker"],
    queryFn: () => getSites(1),
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createIncident({
        kind,
        severity,
        occurredAt: new Date(occurredAt).toISOString(),
        description,
        location: location || undefined,
        siteId: siteId || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["incidents"] });
      setOpen(false);
      setKind("NEAR_MISS");
      setSeverity("LOW");
      setOccurredAt(today);
      setLocation("");
      setSiteId("");
      setDescription("");
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "quality.reportIncident")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (description.trim().length < 10) {
          return setError(t("validation.description"));
        }
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}>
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
        </Field>
        <Field label={t("severity")}>
          <Select value={severity} onValueChange={setSeverity}>
            <SelectTrigger className="w-full min-w-0">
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
      </div>

      <Field label={t("occurredAt")}>
        <Input
          type="date"
          value={occurredAt}
          onChange={(e) => setOccurredAt(e.target.value)}
          // An incident cannot have happened tomorrow.
          max={today}
          required
        />
      </Field>

      <Field label={t("site")}>
        <Select value={siteId} onValueChange={setSiteId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("sitePlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {sites?.items.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label={t("location")}>
        <Input
          value={location}
          placeholder={t("locationPlaceholder")}
          onChange={(e) => setLocation(e.target.value)}
        />
      </Field>

      <Field label={t("descriptionLabel")}>
        <Textarea
          value={description}
          placeholder={t("descriptionPlaceholder")}
          onChange={(e) => setDescription(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}

/**
 * Closing an incident.
 *
 * The root cause and the corrective action are both required, exactly as they
 * are for a complaint (§14). The server enforces it too; this only saves a
 * round trip.
 */
export function CloseIncidentDialog({
  incident,
  onClose,
}: {
  incident: IncidentRow;
  onClose: () => void;
}) {
  const t = useTranslations("quality.close");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();

  const [rootCause, setRootCause] = useState("");
  const [correctiveAction, setCorrectiveAction] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => closeIncident(incident.id, { rootCause, correctiveAction }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["incidents"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="flex flex-col gap-(--card-spacing)"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (rootCause.trim().length < 5 || correctiveAction.trim().length < 5) {
              return setError(t("validation"));
            }
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {incident.reference} — {incident.description}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <Field label={t("rootCause")}>
              <Textarea
                value={rootCause}
                placeholder={t("rootCausePlaceholder")}
                onChange={(e) => setRootCause(e.target.value)}
              />
            </Field>
            <Field label={t("correctiveAction")}>
              <Textarea
                value={correctiveAction}
                placeholder={t("correctiveActionPlaceholder")}
                onChange={(e) => setCorrectiveAction(e.target.value)}
              />
            </Field>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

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
