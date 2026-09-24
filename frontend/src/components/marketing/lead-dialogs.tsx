"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LocateFixed } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  assignLead,
  changeLeadStatus,
  convertLead,
  createLead,
  findLeadDuplicates,
  getBranches,
  getCampaign,
  getCampaigns,
  getMarketers,
  logLeadActivity,
  logMarketingActivity,
  type DuplicateMatches,
  type LeadRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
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
import { currentPosition } from "@/components/devices/geolocation";
import {
  ACTIVITY_KINDS,
  CUSTOMER_TYPES,
  FACILITY_TYPES,
  LEAD_SOURCES,
  LEAD_TRANSITIONS,
  LOST_REASONS,
  NONE,
  nowLocal,
  toIsoOrUndefined,
} from "@/components/marketing/marketing-ui";

function useInvalidateLeads() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ["leads"] });
    queryClient.invalidateQueries({ queryKey: ["lead"] });
    queryClient.invalidateQueries({ queryKey: ["marketing"] });
  };
}

function Picker({
  value,
  onChange,
  options,
  none,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  none?: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {none !== undefined ? <SelectItem value={NONE}>{none}</SelectItem> : null}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Existing leads and customers on the same phone: a warning, not a block. */
export function DuplicateWarning({ matches }: { matches: DuplicateMatches | undefined }) {
  const t = useTranslations("leads.duplicates");
  if (!matches || (!matches.leads.length && !matches.customers.length)) return null;
  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="font-medium">{t("title")}</p>
      <ul className="mt-1 grid gap-0.5 text-xs">
        {matches.leads.map((l) => (
          <li key={l.id}>{t("lead", { reference: l.reference, name: l.contactName })}</li>
        ))}
        {matches.customers.map((c) => (
          <li key={c.id}>{t("customer", { code: c.code, name: c.name })}</li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">{t("hint")}</p>
    </div>
  );
}

/** A new lead. The phone is checked for duplicates when it loses focus. */
export function NewLeadDialog() {
  const t = useTranslations("leads.form");
  const tForms = useTranslations("forms");
  const tSource = useTranslations("leadSource");
  const tType = useTranslations("customerType");
  const tFacility = useTranslations("sites.form.facilityTypes");
  const { user } = useAuth();
  const invalidate = useInvalidateLeads();
  const manageAll = can(user, "leads.manageAll");

  const [open, setOpen] = useState(false);
  const [contactName, setContactName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [source, setSource] = useState<string>("PHONE_CALL");
  const [campaignId, setCampaignId] = useState(NONE);
  const [adId, setAdId] = useState(NONE);
  const [customerType, setCustomerType] = useState(NONE);
  const [facilityType, setFacilityType] = useState(NONE);
  const [interest, setInterest] = useState("");
  const [estimatedValue, setEstimatedValue] = useState("");
  const [assignedToId, setAssignedToId] = useState(NONE);
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatches | undefined>();
  const [error, setError] = useState<string | null>(null);

  const { data: campaigns } = useQuery({
    queryKey: ["marketing", "campaigns", "picker"],
    queryFn: () => getCampaigns(1, {}, 100),
    enabled: open && can(user, "marketing.view"),
  });
  const { data: campaign } = useQuery({
    queryKey: ["marketing", "campaign", campaignId],
    queryFn: () => getCampaign(campaignId),
    enabled: open && campaignId !== NONE && can(user, "marketing.view"),
  });
  const { data: marketers } = useQuery({
    queryKey: ["reference", "marketers"],
    queryFn: getMarketers,
    enabled: open && manageAll,
  });

  const reset = () => {
    setContactName("");
    setCompanyName("");
    setPhone("");
    setEmail("");
    setCity("");
    setSource("PHONE_CALL");
    setCampaignId(NONE);
    setAdId(NONE);
    setCustomerType(NONE);
    setFacilityType(NONE);
    setInterest("");
    setEstimatedValue("");
    setAssignedToId(NONE);
    setNextFollowUpAt("");
    setDuplicates(undefined);
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () =>
      createLead({
        contactName: contactName.trim(),
        companyName: companyName.trim() || undefined,
        phone: phone.trim(),
        email: email.trim() || undefined,
        city: city.trim() || undefined,
        source,
        campaignId: campaignId === NONE ? undefined : campaignId,
        adId: adId === NONE ? undefined : adId,
        customerType: customerType === NONE ? undefined : customerType,
        facilityType: facilityType === NONE ? undefined : facilityType,
        interest: interest.trim() || undefined,
        estimatedValue: estimatedValue ? Number(estimatedValue) : undefined,
        assignedToId: assignedToId === NONE ? undefined : assignedToId,
        nextFollowUpAt: toIsoOrUndefined(nextFollowUpAt),
      }),
    onSuccess: () => {
      invalidate();
      setOpen(false);
      reset();
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "leads.write")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-2xl"
      onSubmit={() => {
        setError(null);
        if (contactName.trim().length < 2) return setError(t("validation.contactName"));
        if (phone.trim().length < 6) return setError(t("validation.phone"));
        if (source === "CAMPAIGN" && campaignId === NONE) return setError(t("validation.campaign"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("contactName")}>
          <Input value={contactName} onChange={(e) => setContactName(e.target.value)} />
        </Field>
        <Field label={t("companyName")}>
          <Input value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
        </Field>
        <Field label={t("phone")}>
          <Input
            dir="ltr"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onBlur={async () => {
              if (phone.replace(/\D/g, "").length < 7) return setDuplicates(undefined);
              try {
                setDuplicates(await findLeadDuplicates(phone));
              } catch {
                setDuplicates(undefined);
              }
            }}
          />
        </Field>
        <Field label={t("email")}>
          <Input dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      </div>
      <DuplicateWarning matches={duplicates} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("source")}>
          <Picker
            value={source}
            onChange={setSource}
            options={LEAD_SOURCES.map((s) => ({ value: s, label: tSource(s) }))}
          />
        </Field>
        {campaigns ? (
          <Field label={t("campaign")}>
            <Picker
              value={campaignId}
              onChange={(v) => {
                setCampaignId(v);
                setAdId(NONE);
              }}
              none={t("none")}
              options={campaigns.items
                .filter((c) => c.status !== "CANCELLED")
                .map((c) => ({ value: c.id, label: c.name }))}
            />
          </Field>
        ) : null}
        {campaign?.ads.length ? (
          <Field label={t("ad")}>
            <Picker
              value={adId}
              onChange={setAdId}
              none={t("none")}
              options={campaign.ads.map((a) => ({ value: a.id, label: a.name }))}
            />
          </Field>
        ) : null}
        <Field label={t("city")}>
          <Input value={city} onChange={(e) => setCity(e.target.value)} />
        </Field>
        <Field label={t("customerType")}>
          <Picker
            value={customerType}
            onChange={setCustomerType}
            none={t("none")}
            options={CUSTOMER_TYPES.map((c) => ({ value: c, label: tType(c) }))}
          />
        </Field>
        <Field label={t("facilityType")}>
          <Picker
            value={facilityType}
            onChange={setFacilityType}
            none={t("none")}
            options={FACILITY_TYPES.map((f) => ({ value: f, label: tFacility(f) }))}
          />
        </Field>
        <Field label={t("estimatedValue")}>
          <Input
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={estimatedValue}
            onChange={(e) => setEstimatedValue(e.target.value)}
          />
        </Field>
        <Field label={t("nextFollowUp")}>
          <Input type="datetime-local" value={nextFollowUpAt} onChange={(e) => setNextFollowUpAt(e.target.value)} />
        </Field>
        {manageAll && marketers ? (
          <Field label={t("assignedTo")}>
            <Picker
              value={assignedToId}
              onChange={setAssignedToId}
              none={t("none")}
              options={marketers.map((m) => ({ value: m.id, label: m.fullName }))}
            />
          </Field>
        ) : null}
      </div>
      <Field label={t("interest")}>
        <Textarea
          rows={2}
          value={interest}
          placeholder={t("interestHint")}
          onChange={(e) => setInterest(e.target.value)}
        />
      </Field>
    </FormDialog>
  );
}

/** Moves a lead; only the targets the server's transition map allows. */
export function ChangeLeadStatusDialog({ lead, onClose }: { lead: LeadRow; onClose: () => void }) {
  const t = useTranslations("leads.status");
  const tForms = useTranslations("forms");
  const tStatus = useTranslations("leadStatus");
  const tReason = useTranslations("leadLostReason");
  const invalidate = useInvalidateLeads();
  const targets = (LEAD_TRANSITIONS[lead.status] ?? []).filter(
    (s) => s !== "WON" || !!lead.customerId,
  );
  const [status, setStatus] = useState(targets[0] ?? "");
  const [lostReason, setLostReason] = useState(NONE);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      changeLeadStatus(lead.id, {
        status,
        lostReason: status === "LOST" && lostReason !== NONE ? lostReason : undefined,
        note: note.trim() || undefined,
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
      description={lead.reference}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (!status) return setError(t("validation.target"));
        if (status === "LOST" && lostReason === NONE) return setError(t("validation.lostReason"));
        mutation.mutate();
      }}
    >
      {targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noTargets")}</p>
      ) : (
        <>
          <Field label={t("target")}>
            <Picker value={status} onChange={setStatus} options={targets.map((s) => ({ value: s, label: tStatus(s) }))} />
          </Field>
          {status === "WON" ? <p className="text-xs text-muted-foreground">{t("wonHint")}</p> : null}
          {status === "LOST" ? (
            <Field label={t("lostReason")}>
              <Picker
                value={lostReason}
                onChange={setLostReason}
                none="—"
                options={LOST_REASONS.map((r) => ({ value: r, label: tReason(r) }))}
              />
            </Field>
          ) : null}
          <Field label={t("note")}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}

/** Assign a lead to someone (managers), or claim an unassigned one. */
export function AssignLeadDialog({ lead, onClose }: { lead: LeadRow; onClose: () => void }) {
  const t = useTranslations("leads.assign");
  const tForms = useTranslations("forms");
  const invalidate = useInvalidateLeads();
  const [assignee, setAssignee] = useState(lead.assignedToId ?? NONE);
  const [error, setError] = useState<string | null>(null);
  const { data: marketers } = useQuery({ queryKey: ["reference", "marketers"], queryFn: getMarketers });
  const mutation = useMutation({
    mutationFn: () => assignLead(lead.id, assignee),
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
      description={lead.reference}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (assignee === NONE) return setError(t("validation"));
        mutation.mutate();
      }}
    >
      <Field label={t("assignee")}>
        <Picker
          value={assignee}
          onChange={setAssignee}
          none="—"
          options={(marketers ?? []).map((m) => ({ value: m.id, label: m.fullName }))}
        />
      </Field>
    </FormDialog>
  );
}

/**
 * Logs a call, visit or field work. With a lead it goes on the lead's
 * timeline (and a first contact moves a NEW lead to CONTACTED); without one
 * it is free-standing field work, optionally for a campaign.
 */
export function LogActivityDialog({
  lead,
  open: controlledOpen,
  onClose,
}: {
  lead?: LeadRow;
  open?: boolean;
  onClose?: () => void;
}) {
  const t = useTranslations("leads.activity");
  const tForms = useTranslations("forms");
  const tKind = useTranslations("marketingActivityKind");
  const { user } = useAuth();
  const invalidate = useInvalidateLeads();
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const close = () => {
    setInnerOpen(false);
    onClose?.();
  };
  const [kind, setKind] = useState<string>(lead ? "CALL" : "FIELD_CANVASS");
  const [occurredAt, setOccurredAt] = useState(nowLocal());
  const [duration, setDuration] = useState("");
  const [location, setLocation] = useState("");
  const [position, setPosition] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [notes, setNotes] = useState("");
  const [nextFollowUpAt, setNextFollowUpAt] = useState("");
  const [campaignId, setCampaignId] = useState(NONE);
  const [error, setError] = useState<string | null>(null);
  const canGeolocate = typeof navigator !== "undefined" && !!navigator.geolocation;

  const { data: campaigns } = useQuery({
    queryKey: ["marketing", "campaigns", "picker"],
    queryFn: () => getCampaigns(1, {}, 100),
    enabled: open && !lead && can(user, "marketing.view"),
  });

  const reset = () => {
    setKind(lead ? "CALL" : "FIELD_CANVASS");
    setOccurredAt(nowLocal());
    setDuration("");
    setLocation("");
    setPosition(null);
    setLocationError(false);
    setOutcome("");
    setNotes("");
    setNextFollowUpAt("");
    setCampaignId(NONE);
    setError(null);
  };

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        kind,
        occurredAt: toIsoOrUndefined(occurredAt),
        durationMinutes: duration ? Number(duration) : undefined,
        location: location.trim() || undefined,
        latitude: position?.latitude,
        longitude: position?.longitude,
        outcome: outcome.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      return lead
        ? logLeadActivity(lead.id, { ...input, nextFollowUpAt: toIsoOrUndefined(nextFollowUpAt) })
        : logMarketingActivity({ ...input, campaignId: campaignId === NONE ? undefined : campaignId });
    },
    onSuccess: () => {
      invalidate();
      reset();
      close();
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "leads.write")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        if (o) setInnerOpen(true);
        else {
          reset();
          close();
        }
      }}
      triggerLabel={lead || controlledOpen !== undefined ? "" : t("trigger")}
      title={lead ? t("leadTitle", { reference: lead.reference }) : t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
      onSubmit={() => {
        setError(null);
        if (!kind) return setError(t("validation.kind"));
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Picker value={kind} onChange={setKind} options={ACTIVITY_KINDS.map((k) => ({ value: k, label: tKind(k) }))} />
        </Field>
        <Field label={t("occurredAt")}>
          <Input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
        </Field>
        <Field label={t("duration")}>
          <Input type="number" inputMode="numeric" min="0" value={duration} onChange={(e) => setDuration(e.target.value)} />
        </Field>
        {!lead && campaigns ? (
          <Field label={t("campaign")}>
            <Picker
              value={campaignId}
              onChange={setCampaignId}
              none={t("none")}
              options={campaigns.items.map((c) => ({ value: c.id, label: c.name }))}
            />
          </Field>
        ) : null}
      </div>
      <Field label={t("location")}>
        <div className="flex gap-2">
          <Input value={location} onChange={(e) => setLocation(e.target.value)} />
          {canGeolocate ? (
            <Button
              type="button"
              variant="outline"
              disabled={locating}
              onClick={async () => {
                setLocating(true);
                setLocationError(false);
                try {
                  setPosition(await currentPosition());
                } catch {
                  setLocationError(true);
                } finally {
                  setLocating(false);
                }
              }}
            >
              <LocateFixed className="size-4" />
              <span className="sr-only sm:not-sr-only">{locating ? t("locating") : t("useLocation")}</span>
            </Button>
          ) : null}
        </div>
        {position ? (
          <span className="text-xs text-muted-foreground">{t("located", { accuracy: position.accuracy })}</span>
        ) : locationError ? (
          <span className="text-xs text-destructive">{t("locationError")}</span>
        ) : null}
      </Field>
      <Field label={t("outcome")}>
        <Input value={outcome} maxLength={191} onChange={(e) => setOutcome(e.target.value)} />
      </Field>
      <Field label={t("notes")}>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {lead ? (
        <Field label={t("nextFollowUp")}>
          <Input type="datetime-local" value={nextFollowUpAt} onChange={(e) => setNextFollowUpAt(e.target.value)} />
        </Field>
      ) : null}
    </FormDialog>
  );
}

/** Turns a lead into a customer: a new one, or one already on file with the same phone. */
export function ConvertLeadDialog({ lead, onClose }: { lead: LeadRow; onClose: () => void }) {
  const t = useTranslations("leads.convert");
  const tForms = useTranslations("forms");
  const tType = useTranslations("customerType");
  const tFacility = useTranslations("sites.form.facilityTypes");
  const locale = useLocale();
  const invalidate = useInvalidateLeads();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState(lead.companyName || lead.contactName);
  const [type, setType] = useState<string>(lead.customerType ?? "COMMERCIAL");
  const [taxNumber, setTaxNumber] = useState("");
  const [addSite, setAddSite] = useState(true);
  const [siteName, setSiteName] = useState(lead.companyName || lead.contactName);
  const [siteAddress, setSiteAddress] = useState(lead.address ?? "");
  const [siteCity, setSiteCity] = useState(lead.city ?? "");
  const [facilityType, setFacilityType] = useState(lead.facilityType ?? NONE);
  const [branchId, setBranchId] = useState(NONE);
  const [existingId, setExistingId] = useState(NONE);
  const [error, setError] = useState<string | null>(null);

  const { data: matches } = useQuery({
    queryKey: ["leads", "duplicates", lead.phone],
    queryFn: () => findLeadDuplicates(lead.phone, lead.id),
  });
  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: getBranches });

  const mutation = useMutation({
    mutationFn: () =>
      mode === "existing"
        ? convertLead(lead.id, { customerId: existingId })
        : convertLead(lead.id, {
            customer: { name: name.trim(), type, taxNumber: taxNumber.trim() || undefined },
            site: addSite
              ? {
                  name: siteName.trim(),
                  address: siteAddress.trim(),
                  city: siteCity.trim(),
                  facilityType: facilityType === NONE ? undefined : facilityType,
                  branchId: branchId === NONE ? undefined : branchId,
                }
              : undefined,
          }),
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["customers"] });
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
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
      onSubmit={() => {
        setError(null);
        if (mode === "existing") {
          if (existingId === NONE) return setError(t("validation.existing"));
        } else {
          if (name.trim().length < 2) return setError(t("validation.name"));
          if (addSite && (siteName.trim().length < 2 || siteAddress.trim().length < 3 || siteCity.trim().length < 2))
            return setError(t("validation.site"));
        }
        mutation.mutate();
      }}
    >
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={mode === "new" ? "default" : "outline"} onClick={() => setMode("new")}>
          {t("modeNew")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "existing" ? "default" : "outline"}
          onClick={() => setMode("existing")}
        >
          {t("modeExisting")}
        </Button>
      </div>
      {mode === "existing" ? (
        matches?.customers.length ? (
          <Field label={t("existing")}>
            <Picker
              value={existingId}
              onChange={setExistingId}
              none="—"
              options={matches.customers.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
            />
          </Field>
        ) : (
          <p className="text-sm text-muted-foreground">{t("existingNone")}</p>
        )
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("customerName")}>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t("customerType")}>
              <Picker value={type} onChange={setType} options={CUSTOMER_TYPES.map((c) => ({ value: c, label: tType(c) }))} />
            </Field>
            <Field label={t("taxNumber")}>
              <Input dir="ltr" value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} />
            </Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={addSite} onChange={(e) => setAddSite(e.target.checked)} />
            {t("addSite")}
          </label>
          {addSite ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("siteName")}>
                <Input value={siteName} onChange={(e) => setSiteName(e.target.value)} />
              </Field>
              <Field label={t("siteCity")}>
                <Input value={siteCity} onChange={(e) => setSiteCity(e.target.value)} />
              </Field>
              <Field label={t("siteAddress")}>
                <Input value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} />
              </Field>
              <Field label={t("facilityType")}>
                <Picker
                  value={facilityType}
                  onChange={setFacilityType}
                  none={t("none")}
                  options={FACILITY_TYPES.map((f) => ({ value: f, label: tFacility(f) }))}
                />
              </Field>
              <Field label={t("branch")}>
                <Picker
                  value={branchId}
                  onChange={setBranchId}
                  none={t("none")}
                  options={(branches ?? []).map((b) => ({ value: b.id, label: locale === "ar" ? b.nameAr : b.nameEn }))}
                />
              </Field>
            </div>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
