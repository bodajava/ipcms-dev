"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { assignLead, deleteLead, getLead, type LeadRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Amount } from "@/components/finance/finance-ui";
import { Link } from "@/i18n/navigation";
import { QuoteFormDialog } from "@/components/quotes/quote-form-dialog";
import {
  AssignLeadDialog,
  ChangeLeadStatusDialog,
  ConvertLeadDialog,
  LogActivityDialog,
} from "@/components/marketing/lead-dialogs";
import { Detail, useDateTime } from "@/components/marketing/marketing-ui";

type Action = "status" | "assign" | "activity" | "convert" | "quote" | null;

/**
 * One lead's file: who they are, where they came from, everything done with
 * them, and the quotes that answer them. Every action a user's permissions
 * and the lead's state allow is here, so the pipeline list stays a list.
 */
export function LeadFileDialog({ leadId, onClose }: { leadId: string; onClose: () => void }) {
  const t = useTranslations("leads.file");
  const tLeads = useTranslations("leads");
  const tSource = useTranslations("leadSource");
  const tKind = useTranslations("marketingActivityKind");
  const tStatus = useTranslations("leadStatus");
  const tReason = useTranslations("leadLostReason");
  const { user } = useAuth();
  const when = useDateTime();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action>(null);

  const { data: lead } = useQuery({ queryKey: ["lead", leadId], queryFn: () => getLead(leadId) });

  const claim = useMutation({
    mutationFn: () => assignLead(leadId, user!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteLead(leadId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      onClose();
    },
  });

  const manageAll = can(user, "leads.manageAll");
  const mine = !!lead && (!lead.assignedToId || lead.assignedToId === user?.id);
  const mayWork = can(user, "leads.write") && (manageAll || mine);
  const closed = lead?.status === "WON";

  const row: LeadRow | undefined = lead;

  return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {lead ? t("title", { reference: lead.reference }) : "…"}
              {lead ? <StatusBadge value={lead.status} namespace="leadStatus" /> : null}
            </DialogTitle>
            <DialogDescription>
              {lead ? [lead.contactName, lead.companyName].filter(Boolean).join(" · ") : ""}
            </DialogDescription>
          </DialogHeader>

          {lead ? (
            <div className="grid gap-5">
              {mayWork ? (
                <div className="flex flex-wrap gap-2">
                  {!closed ? (
                    <Button size="sm" variant="outline" onClick={() => setAction("activity")}>
                      {tLeads("activity.trigger")}
                    </Button>
                  ) : null}
                  {!closed ? (
                    <Button size="sm" variant="outline" onClick={() => setAction("status")}>
                      {tLeads("status.trigger")}
                    </Button>
                  ) : null}
                  {!lead.customerId && lead.status !== "LOST" ? (
                    <Button size="sm" variant="outline" onClick={() => setAction("convert")}>
                      {tLeads("convert.trigger")}
                    </Button>
                  ) : null}
                  {lead.customerId && !closed && lead.status !== "LOST" && can(user, "quotes.write") ? (
                    <Button size="sm" onClick={() => setAction("quote")}>
                      {t("createQuote")}
                    </Button>
                  ) : null}
                  {manageAll ? (
                    <Button size="sm" variant="outline" onClick={() => setAction("assign")}>
                      {tLeads("assign.trigger")}
                    </Button>
                  ) : !lead.assignedToId ? (
                    <Button size="sm" variant="outline" disabled={claim.isPending} onClick={() => claim.mutate()}>
                      {tLeads("assign.claim")}
                    </Button>
                  ) : null}
                  {can(user, "leads.delete") && lead.quotes.length === 0 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      disabled={remove.isPending}
                      onClick={() => {
                        if (window.confirm(t("deleteConfirm"))) remove.mutate();
                      }}
                    >
                      {t("delete")}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <Detail label={t("contact")}>{lead.contactName}</Detail>
                <Detail label={t("company")}>{lead.companyName}</Detail>
                <Detail label={t("phone")}>
                  <a dir="ltr" href={`tel:${lead.phone}`} className="underline-offset-2 hover:underline">
                    {lead.phone}
                  </a>
                </Detail>
                <Detail label={t("email")}>{lead.email ? <span dir="ltr">{lead.email}</span> : null}</Detail>
                <Detail label={t("city")}>{lead.city}</Detail>
                <Detail label={t("source")}>{tSource(lead.source)}</Detail>
                <Detail label={t("campaign")}>{lead.campaign?.name}</Detail>
                <Detail label={t("ad")}>{lead.ad?.name}</Detail>
                <Detail label={t("assignedTo")}>{lead.assignedTo?.fullName ?? tLeads("unassigned")}</Detail>
                <Detail label={t("estimatedValue")}>
                  {lead.estimatedValue ? <Amount value={lead.estimatedValue} /> : null}
                </Detail>
                <Detail label={t("followUp")}>{lead.nextFollowUpAt ? when(lead.nextFollowUpAt) : null}</Detail>
                <Detail label={t("customer")}>
                  {lead.customer ? (
                    <Link href="/customers" className="underline-offset-2 hover:underline">
                      <bdi>{lead.customer.code}</bdi> · {lead.customer.name}
                    </Link>
                  ) : null}
                </Detail>
                {lead.referredBy ? <Detail label={t("referredBy")}>{lead.referredBy}</Detail> : null}
                {lead.lostReason ? (
                  <Detail label={t("lostReason")}>
                    {tReason(lead.lostReason)}
                    {lead.lostNote ? ` — ${lead.lostNote}` : ""}
                  </Detail>
                ) : null}
              </div>
              {lead.interest ? <Detail label={t("interest")}>{lead.interest}</Detail> : null}

              <section className="grid gap-2">
                <h3 className="text-sm font-medium">{t("quotes")}</h3>
                {lead.quotes.length ? (
                  <ul className="grid gap-1 text-sm">
                    {lead.quotes.map((q) => (
                      <li key={q.id} className="flex flex-wrap items-center gap-2">
                        <Link href={`/quotes/view?id=${q.id}`} className="font-mono text-xs underline-offset-2 hover:underline">
                          {q.reference}
                        </Link>
                        <StatusBadge value={q.status} />
                        <Amount value={q.total} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {lead.customerId ? t("noQuotes") : t("quoteHint")}
                  </p>
                )}
              </section>

              <section className="grid gap-2">
                <h3 className="text-sm font-medium">{t("timeline")}</h3>
                {lead.activities.length ? (
                  <ol className="grid gap-3 border-s ps-4">
                    {lead.activities.map((a) => (
                      <li key={a.id} className="grid gap-0.5 text-sm">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">
                            {a.kind === "STATUS_CHANGE" && a.toStatus
                              ? `${a.fromStatus ? tStatus(a.fromStatus) : "—"} → ${tStatus(a.toStatus)}`
                              : tKind(a.kind)}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {when(a.occurredAt)} · {t("by", { name: a.user.fullName })}
                          </span>
                        </span>
                        {a.outcome ? <span>{a.outcome}</span> : null}
                        {a.notes ? <span className="text-muted-foreground">{a.notes}</span> : null}
                        {a.location ? <span className="text-xs text-muted-foreground">{a.location}</span> : null}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("noActivity")}</p>
                )}
              </section>
            </div>
          ) : (
            <div className="h-40 animate-pulse rounded bg-muted" />
          )}
          {row && action === "status" ? <ChangeLeadStatusDialog lead={row} onClose={() => setAction(null)} /> : null}
          {row && action === "assign" ? <AssignLeadDialog lead={row} onClose={() => setAction(null)} /> : null}
          {row && action === "convert" ? <ConvertLeadDialog lead={row} onClose={() => setAction(null)} /> : null}
          {row && action === "activity" ? (
            <LogActivityDialog lead={row} open onClose={() => setAction(null)} />
          ) : null}
          {row && action === "quote" && row.customerId ? (
            <QuoteFormDialog
              mode="create"
              lead={{ id: row.id, customerId: row.customerId }}
              open
              onOpenChange={(o) => {
                if (!o) {
                  setAction(null);
                  queryClient.invalidateQueries({ queryKey: ["lead", leadId] });
                }
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
  );
}
