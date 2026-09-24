"use client";

import {
  CircleCheck,
  CircleX,
  Clock,
  FilePen,
  FilePlus,
  GitBranch,
  Hourglass,
  Send,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import type { QuoteDetail, QuoteEventKind } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";

const ICONS: Record<QuoteEventKind, LucideIcon> = {
  CREATED: FilePlus,
  UPDATED: FilePen,
  SENT: Send,
  ACCEPTED: CircleCheck,
  REJECTED: CircleX,
  EXPIRED: Hourglass,
  REVISED: GitBranch,
};

/** Who did what to the quote and when, oldest first, read from QuoteEvent. */
export function QuoteTimeline({ quote }: { quote: QuoteDetail }) {
  const t = useTranslations("quotes.timeline");
  const tDetail = useTranslations("quotes.detail");
  const locale = useLocale();
  const when = (v: string) =>
    new Date(v).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const open = quote.status === "DRAFT" || quote.status === "SENT";

  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <h2 className="text-sm font-semibold">{t("title")}</h2>
      <ol className="grid gap-3">
        {quote.events.map((e) => {
          const Icon = ICONS[e.kind] ?? Clock;
          const withNote = e.kind === "ACCEPTED" || e.kind === "REVISED";
          return (
            <li key={e.id} className="flex gap-3">
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted">
                <Icon className="size-3.5" aria-hidden />
              </span>
              <div className="grid min-w-0 gap-0.5 text-sm">
                <span className="font-medium">
                  {withNote ? t(e.kind, { note: e.note ?? "" }) : t(e.kind)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {e.actor?.fullName ?? t("system")} · {when(e.createdAt)}
                </span>
                {!withNote && e.note ? (
                  <p className="text-xs whitespace-pre-line">{e.note}</p>
                ) : null}
              </div>
            </li>
          );
        })}
        {open && quote.validUntil ? (
          <li className="flex gap-3 opacity-70">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed">
              <Hourglass className="size-3.5" aria-hidden />
            </span>
            <div className="grid gap-0.5 text-sm">
              <span className="font-medium">{t("validityEnds")}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(quote.validUntil).toLocaleDateString(locale, { dateStyle: "medium" })}
              </span>
            </div>
          </li>
        ) : null}
      </ol>

      {quote.revisedFrom || quote.revisions.length ? (
        <div className="grid gap-2 border-t pt-3 text-sm">
          {quote.revisedFrom ? (
            <Link href={`/quotes/view?id=${quote.revisedFrom.id}`} className="text-accent-text hover:underline">
              {tDetail("revisedFrom", { reference: quote.revisedFrom.reference })}
            </Link>
          ) : null}
          {quote.revisions.length ? (
            <div className="grid gap-1">
              <span className="text-xs text-muted-foreground">{tDetail("revisions")}</span>
              {quote.revisions.map((r) => (
                <Link
                  key={r.id}
                  href={`/quotes/view?id=${r.id}`}
                  className="flex items-center justify-between gap-2 hover:underline"
                >
                  <bdi className="font-mono text-xs">{r.reference}</bdi>
                  <StatusBadge value={r.status} />
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
