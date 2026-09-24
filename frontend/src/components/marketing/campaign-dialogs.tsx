"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  createAd,
  createCampaign,
  deleteAd,
  getBranches,
  getCampaign,
  getMarketers,
  setMarketingTarget,
  updateAd,
  updateCampaign,
  type AdRow,
  type CampaignRow,
  type TeamPerformanceRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { NewExpenseDialog } from "@/components/forms/expense-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount } from "@/components/finance/finance-ui";
import {
  AD_STATUSES,
  Bar,
  CAMPAIGN_STATUSES,
  CHANNELS,
  Detail,
  NONE,
  Pct,
  useShortDate,
} from "@/components/marketing/marketing-ui";

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["marketing"] });
}

function Picker({
  value,
  onChange,
  options,
  none,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  none?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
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

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/** Create a campaign, or edit one (including its status). */
export function CampaignFormDialog({ campaign, onClose }: { campaign?: CampaignRow; onClose?: () => void }) {
  const t = useTranslations("marketing.campaignForm");
  const tForms = useTranslations("forms");
  const tChannel = useTranslations("marketingChannel");
  const tStatus = useTranslations("campaignStatus");
  const locale = useLocale();
  const { user } = useAuth();
  const invalidate = useInvalidate();
  const editing = !!campaign;
  const [open, setOpen] = useState(editing);
  const [name, setName] = useState(campaign?.name ?? "");
  const [channel, setChannel] = useState<string>(campaign?.channel ?? "FACEBOOK");
  const [status, setStatus] = useState<string>(campaign?.status ?? "PLANNED");
  const [objective, setObjective] = useState(campaign?.objective ?? "");
  const [audience, setAudience] = useState(campaign?.targetAudience ?? "");
  const [startDate, setStartDate] = useState(day(campaign?.startDate) || new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(day(campaign?.endDate));
  const [budget, setBudget] = useState(campaign ? String(Number(campaign.budget)) : "");
  const [branchId, setBranchId] = useState(campaign?.branchId ?? NONE);
  const [ownerId, setOwnerId] = useState(campaign?.ownerId ?? NONE);
  const [error, setError] = useState<string | null>(null);

  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: getBranches, enabled: open });
  const { data: marketers } = useQuery({ queryKey: ["reference", "marketers"], queryFn: getMarketers, enabled: open });

  const close = () => {
    setOpen(false);
    onClose?.();
  };

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        channel,
        objective: objective.trim() || undefined,
        targetAudience: audience.trim() || undefined,
        startDate: new Date(startDate).toISOString(),
        endDate: endDate ? new Date(endDate).toISOString() : undefined,
        budget: budget ? Number(budget) : 0,
        branchId: branchId === NONE ? undefined : branchId,
        ownerId: ownerId === NONE ? undefined : ownerId,
      };
      return campaign
        ? updateCampaign(campaign.id, { ...input, ...(status !== campaign.status ? { status } : {}) })
        : createCampaign(input);
    },
    onSuccess: () => {
      invalidate();
      close();
      if (!editing) {
        setName("");
        setObjective("");
        setAudience("");
        setBudget("");
        setEndDate("");
      }
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "marketing.manageCampaigns")) return null;

  const statusOptions =
    campaign?.status === "COMPLETED" ? ["COMPLETED", "ACTIVE"] : [...CAMPAIGN_STATUSES];

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        if (o) setOpen(true);
        else close();
        setError(null);
      }}
      triggerLabel={editing ? "" : t("trigger")}
      title={campaign ? t("editTitle", { reference: campaign.reference }) : t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-2xl"
      onSubmit={() => {
        setError(null);
        if (name.trim().length < 2) return setError(t("validation.name"));
        if (endDate && endDate < startDate) return setError(t("validation.dates"));
        mutation.mutate();
      }}
    >
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("channel")}>
          <Picker value={channel} onChange={setChannel} options={CHANNELS.map((c) => ({ value: c, label: tChannel(c) }))} />
        </Field>
        {editing ? (
          <Field label={t("status")}>
            <Picker value={status} onChange={setStatus} options={statusOptions.map((s) => ({ value: s, label: tStatus(s) }))} />
          </Field>
        ) : null}
        <Field label={t("startDate")}>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </Field>
        <Field label={t("endDate")}>
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <Field label={t("budget")}>
          <Input type="number" inputMode="decimal" min="0" step="0.01" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        <Field label={t("owner")}>
          <Picker
            value={ownerId}
            onChange={setOwnerId}
            none={t("none")}
            options={(marketers ?? []).map((m) => ({ value: m.id, label: m.fullName }))}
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
        <Field label={t("audience")}>
          <Input value={audience} onChange={(e) => setAudience(e.target.value)} />
        </Field>
      </div>
      <Field label={t("objective")}>
        <Textarea rows={2} value={objective} onChange={(e) => setObjective(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Add an ad to a campaign, or edit one (its metrics included). */
export function AdFormDialog({ campaignId, ad, onClose }: { campaignId: string; ad?: AdRow; onClose: () => void }) {
  const t = useTranslations("marketing.adForm");
  const tForms = useTranslations("forms");
  const tChannel = useTranslations("marketingChannel");
  const tStatus = useTranslations("adStatus");
  const invalidate = useInvalidate();
  const [name, setName] = useState(ad?.name ?? "");
  const [channel, setChannel] = useState(ad?.channel ?? NONE);
  const [placement, setPlacement] = useState(ad?.placement ?? "");
  const [url, setUrl] = useState(ad?.url ?? "");
  const [trackingCode, setTrackingCode] = useState(ad?.trackingCode ?? "");
  const [status, setStatus] = useState<string>(ad?.status ?? "DRAFT");
  const [impressions, setImpressions] = useState(String(ad?.impressions ?? 0));
  const [clicks, setClicks] = useState(String(ad?.clicks ?? 0));
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        channel: channel === NONE ? undefined : channel,
        placement: placement.trim() || undefined,
        url: url.trim() || undefined,
        trackingCode: trackingCode.trim(),
        status,
        impressions: Number(impressions) || 0,
        clicks: Number(clicks) || 0,
      };
      return ad ? updateAd(ad.id, input) : createAd(campaignId, { ...input, trackingCode: input.trackingCode || undefined });
    },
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
      title={ad ? t("editTitle") : t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      contentClassName="max-h-[92dvh] overflow-y-auto sm:max-w-lg"
      onSubmit={() => {
        setError(null);
        if (name.trim().length < 2) return setError(t("validation.name"));
        if ((Number(clicks) || 0) > (Number(impressions) || 0)) return setError(t("validation.clicks"));
        mutation.mutate();
      }}
    >
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("channel")}>
          <Picker
            value={channel}
            onChange={setChannel}
            none={t("sameAsCampaign")}
            options={CHANNELS.map((c) => ({ value: c, label: tChannel(c) }))}
          />
        </Field>
        <Field label={t("status")}>
          <Picker value={status} onChange={setStatus} options={AD_STATUSES.map((s) => ({ value: s, label: tStatus(s) }))} />
        </Field>
        <Field label={t("impressions")}>
          <Input type="number" inputMode="numeric" min="0" value={impressions} onChange={(e) => setImpressions(e.target.value)} />
        </Field>
        <Field label={t("clicks")}>
          <Input type="number" inputMode="numeric" min="0" value={clicks} onChange={(e) => setClicks(e.target.value)} />
        </Field>
        <Field label={t("trackingCode")}>
          <Input dir="ltr" value={trackingCode} onChange={(e) => setTrackingCode(e.target.value)} />
        </Field>
        <Field label={t("placement")}>
          <Input value={placement} onChange={(e) => setPlacement(e.target.value)} />
        </Field>
      </div>
      <Field label={t("url")}>
        <Input dir="ltr" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** A marketer's monthly target (management only). */
export function SetTargetDialog({ row, month, onClose }: { row: TeamPerformanceRow; month: string; onClose: () => void }) {
  const t = useTranslations("marketing.targetForm");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [leads, setLeads] = useState(String(row.target?.leadsTarget ?? 0));
  const [won, setWon] = useState(String(row.target?.wonTarget ?? 0));
  const [visits, setVisits] = useState(String(row.target?.visitsTarget ?? 0));
  const [revenue, setRevenue] = useState(String(Number(row.target?.revenueTarget ?? 0)));
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () =>
      setMarketingTarget({
        userId: row.user.id,
        month,
        leadsTarget: Math.max(0, Math.round(Number(leads) || 0)),
        wonTarget: Math.max(0, Math.round(Number(won) || 0)),
        visitsTarget: Math.max(0, Math.round(Number(visits) || 0)),
        revenueTarget: Math.max(0, Number(revenue) || 0),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["marketing", "team"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      triggerLabel=""
      title={t("title", { name: row.user.fullName })}
      description={t("description", { month })}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => mutation.mutate()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("leads")}>
          <Input type="number" inputMode="numeric" min="0" value={leads} onChange={(e) => setLeads(e.target.value)} />
        </Field>
        <Field label={t("won")}>
          <Input type="number" inputMode="numeric" min="0" value={won} onChange={(e) => setWon(e.target.value)} />
        </Field>
        <Field label={t("visits")}>
          <Input type="number" inputMode="numeric" min="0" value={visits} onChange={(e) => setVisits(e.target.value)} />
        </Field>
        <Field label={t("revenue")}>
          <Input type="number" inputMode="decimal" min="0" step="0.01" value={revenue} onChange={(e) => setRevenue(e.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

/** One campaign: budget against spend, its ads and their metrics, spend and leads. */
export function CampaignDetailDialog({ campaignId, onClose }: { campaignId: string; onClose: () => void }) {
  const t = useTranslations("marketing.campaign");
  const tForm = useTranslations("marketing.campaignForm");
  const tAd = useTranslations("marketing.adForm");
  const tChannel = useTranslations("marketingChannel");
  const { user } = useAuth();
  const date = useShortDate();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState(false);
  const [adForm, setAdForm] = useState<AdRow | "new" | null>(null);
  const { data: c } = useQuery({ queryKey: ["marketing", "campaign", campaignId], queryFn: () => getCampaign(campaignId) });
  const removeAd = useMutation({ mutationFn: deleteAd, onSuccess: invalidate });
  const manage = can(user, "marketing.manageCampaigns");
  const open = c && c.status !== "CANCELLED" && c.status !== "COMPLETED";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {c ? t("title", { reference: c.reference, name: c.name }) : "…"}
            {c ? <StatusBadge value={c.status} namespace="campaignStatus" /> : null}
          </DialogTitle>
          <DialogDescription>
            {c ? `${tChannel(c.channel)} · ${date(c.startDate)}${c.endDate ? ` – ${date(c.endDate)}` : ""}` : ""}
          </DialogDescription>
        </DialogHeader>
        {c ? (
          <div className="grid gap-5">
            <div className="flex flex-wrap gap-2">
              {manage && c.status !== "CANCELLED" ? (
                <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                  {tForm("editTrigger")}
                </Button>
              ) : null}
              {manage && open ? (
                <Button size="sm" variant="outline" onClick={() => setAdForm("new")}>
                  {tAd("trigger")}
                </Button>
              ) : null}
              {can(user, "expenses.submit") && c.status !== "CANCELLED" ? (
                <NewExpenseDialog campaign={{ id: c.id, name: c.name }} triggerLabel={t("recordSpend")} />
              ) : null}
            </div>

            <div className="grid gap-2 rounded-lg border p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span>
                  {t("spend")}: <Amount value={c.spend} strong />
                </span>
                <span className="text-muted-foreground">
                  {t("budget")}: <Amount value={c.budget} />
                </span>
              </div>
              {Number(c.budget) > 0 ? (
                <>
                  <Bar value={Number(c.spend)} max={Number(c.budget)} tone={Number(c.spend) > Number(c.budget) ? "destructive" : "primary"} />
                  <span className="text-xs text-muted-foreground">{t("budgetUsed", { pct: c.budgetUsedPct ?? 0 })}</span>
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{t("noBudget")}</span>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Detail label={t("owner")}>{c.owner?.fullName}</Detail>
              <Detail label={t("audience")}>{c.targetAudience}</Detail>
              <Detail label={t("adLeads")}>
                {c.leadCount} · <Pct value={c.leadCount ? Math.round((c.wonCount / c.leadCount) * 1000) / 10 : null} />
              </Detail>
            </div>
            {c.objective ? <Detail label={t("objective")}>{c.objective}</Detail> : null}

            <section className="grid gap-2">
              <h3 className="text-sm font-medium">{t("ads")}</h3>
              {c.ads.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr>
                        <th className="py-1 text-start font-normal">{tAd("name")}</th>
                        <th className="py-1 text-start font-normal">{tAd("status")}</th>
                        <th className="py-1 text-end font-normal">{t("impressions")}</th>
                        <th className="py-1 text-end font-normal">{t("clicks")}</th>
                        <th className="py-1 text-end font-normal">{t("ctr")}</th>
                        <th className="py-1 text-end font-normal">{t("adLeads")}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {c.ads.map((ad) => (
                        <tr key={ad.id} className="border-t">
                          <td className="py-1.5">
                            <span className="grid">
                              <span>{ad.name}</span>
                              {ad.trackingCode ? (
                                <bdi className="font-mono text-xs text-muted-foreground">{ad.trackingCode}</bdi>
                              ) : null}
                            </span>
                          </td>
                          <td className="py-1.5">
                            <StatusBadge value={ad.status} namespace="adStatus" />
                          </td>
                          <td className="py-1.5 text-end tabular-nums" dir="ltr">{ad.impressions.toLocaleString()}</td>
                          <td className="py-1.5 text-end tabular-nums" dir="ltr">{ad.clicks.toLocaleString()}</td>
                          <td className="py-1.5 text-end"><Pct value={ad.ctrPct} /></td>
                          <td className="py-1.5 text-end tabular-nums">{ad.leads ?? 0}</td>
                          <td className="py-1.5 text-end">
                            {manage ? (
                              <div className="flex justify-end gap-1">
                                <Button size="sm" variant="ghost" onClick={() => setAdForm(ad)}>
                                  {tAd("editTrigger")}
                                </Button>
                                {!ad.leads ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="text-destructive"
                                    disabled={removeAd.isPending}
                                    onClick={() => removeAd.mutate(ad.id)}
                                  >
                                    {t("delete")}
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t("noAds")}</p>
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="text-sm font-medium">{t("spendList")}</h3>
              {c.expenses.length ? (
                <ul className="grid gap-1 text-sm">
                  {c.expenses.map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {date(e.incurredOn)} · {e.description}
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusBadge value={e.status} />
                        <Amount value={e.amount} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("noSpend")}</p>
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="text-sm font-medium">{t("leads")}</h3>
              {c.leads.length ? (
                <ul className="grid gap-1 text-sm">
                  {c.leads.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-2">
                      <bdi className="font-mono text-xs">{l.reference}</bdi>
                      <span>{[l.contactName, l.companyName].filter(Boolean).join(" · ")}</span>
                      <StatusBadge value={l.status} namespace="leadStatus" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("noLeads")}</p>
              )}
            </section>
          </div>
        ) : (
          <div className="h-40 animate-pulse rounded bg-muted" />
        )}
        {c && editing ? <CampaignFormDialog campaign={c} onClose={() => setEditing(false)} /> : null}
        {c && adForm ? (
          <AdFormDialog campaignId={c.id} ad={adForm === "new" ? undefined : adForm} onClose={() => setAdForm(null)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
