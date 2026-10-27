"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Printer } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { getQuote, reviseQuote, sendQuote } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { DocumentPdfButton } from "@/components/reports/document-pdf-button";
import { QuoteDocument, useCompanyProfile, useQuoteMoney } from "@/components/quotes/quote-document";
import { SignatureBlock } from "@/components/signatures/signature-block";
import { QuoteTimeline } from "@/components/quotes/quote-timeline";
import { QuoteConversionCard } from "@/components/quotes/quote-conversion-card";
import { QuoteFormDialog } from "@/components/quotes/quote-form-dialog";
import { AcceptQuoteDialog } from "@/components/quotes/accept-quote-dialog";
import { RejectQuoteDialog } from "@/components/quotes/reject-quote-dialog";

// Statuses a quote can still be signed in (the server checks the same list):
// the company signs to issue it, the customer to accept it.
const SIGNABLE = ["DRAFT", "SENT", "ACCEPTED"];

export function QuoteDetailSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]" aria-busy>
      <div className="h-[32rem] animate-pulse rounded-xl bg-muted" />
      <div className="grid content-start gap-4">
        <div className="h-48 animate-pulse rounded-xl bg-muted" />
        <div className="h-32 animate-pulse rounded-xl bg-muted" />
      </div>
    </div>
  );
}

/**
 * One quote: the document on the left (what prints), its history and the
 * contract it became on the right, and the actions its status allows.
 */
export function QuoteDetailView() {
  const id = useSearchParams().get("id") ?? "";
  const t = useTranslations("quotes");
  const tTable = useTranslations("table");
  const locale = useLocale();
  const router = useRouter();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: company } = useCompanyProfile();
  const money = useQuoteMoney(company?.currency);
  const [dialog, setDialog] = useState<"edit" | "accept" | "reject" | null>(null);

  const { data: quote, isLoading, error } = useQuery({
    queryKey: ["quote", id],
    queryFn: () => getQuote(id),
    enabled: !!id,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["quote", id] });
    queryClient.invalidateQueries({ queryKey: ["quotes"] });
  };
  const send = useMutation({ mutationFn: () => sendQuote(id), onSuccess: refresh });
  const revise = useMutation({
    mutationFn: () => reviseQuote(id),
    onSuccess: (created) => {
      refresh();
      router.push(`/quotes/view?id=${created.id}`);
    },
  });

  const Back = locale === "ar" ? ArrowRight : ArrowLeft;
  const backLink = (
    <Link
      href="/quotes"
      className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <Back className="size-4" aria-hidden />
      {t("detail.back")}
    </Link>
  );

  if (isLoading) return <QuoteDetailSkeleton />;
  if (error || !quote) {
    const forbidden = (error as { status?: number } | null)?.status === 403;
    return (
      <div className="grid gap-4">
        {backLink}
        <p className="text-sm text-muted-foreground">
          {forbidden ? tTable("forbidden") : t("detail.notFound")}
        </p>
      </div>
    );
  }

  const mayWrite = can(user, "quotes.write");
  const isOpen = quote.status === "DRAFT" || quote.status === "SENT";
  const canAccept = mayWrite && isOpen && !quote.isExpired;
  const revisable = ["SENT", "REJECTED", "EXPIRED"].includes(quote.status);
  const actionError = send.isError || revise.isError;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {backLink}
          <StatusBadge value={quote.status} />
          {isOpen && quote.daysToExpiry != null ? (
            quote.isExpired ? (
              <Badge variant="destructive">{t("detail.expired")}</Badge>
            ) : (
              <Badge
                variant="outline"
                className={quote.daysToExpiry <= 7 ? "border-amber-500 text-amber-700 dark:text-amber-400" : ""}
              >
                {t("detail.expiresIn", { count: Math.max(0, quote.daysToExpiry) })}
              </Badge>
            )
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mayWrite && quote.status === "DRAFT" ? (
            <>
              <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
                {t("actions.edit")}
              </Button>
              <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate()}>
                {t("actions.send")}
              </Button>
            </>
          ) : null}
          {canAccept ? (
            <Button size="sm" onClick={() => setDialog("accept")}>
              {t("actions.accept")}
            </Button>
          ) : null}
          {mayWrite && isOpen ? (
            <Button size="sm" variant="outline" onClick={() => setDialog("reject")}>
              {t("actions.reject")}
            </Button>
          ) : null}
          {mayWrite && revisable ? (
            <Button size="sm" variant="outline" disabled={revise.isPending} onClick={() => revise.mutate()}>
              {t("actions.revise")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            {t("detail.print")}
          </Button>
          <DocumentPdfButton kind="quote" id={quote.id} reference={quote.reference} />
        </div>
      </div>
      {actionError ? (
        <p className="text-sm text-destructive print:hidden">{t("actions.error")}</p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] print:block">
        <div className="grid min-w-0 content-start gap-6">
          <QuoteDocument quote={quote} />
          {/* Capturing the signatures; on paper the document carries them itself. */}
          <div className="rounded-xl border bg-card p-4 sm:p-6 print:hidden">
            <SignatureBlock
              subject="QUOTE"
              subjectId={quote.id}
              signatures={quote.signatures}
              expectedParties={["CUSTOMER", "COMPANY"]}
              signable={SIGNABLE.includes(quote.status)}
              defaultSignerName={quote.defaultSigner?.name}
              defaultSignerTitle={quote.defaultSigner?.title}
              summary={
                <span>
                  {quote.reference} · {quote.customer.name} · {money(quote.total)}
                </span>
              }
              invalidate={[["quote", id], ["quotes"]]}
            />
          </div>
        </div>
        <aside className="grid content-start gap-4 print:hidden">
          <QuoteTimeline quote={quote} />
          <QuoteConversionCard
            quote={quote}
            currency={company?.currency}
            onAccept={canAccept ? () => setDialog("accept") : undefined}
          />
        </aside>
      </div>

      {dialog === "edit" ? (
        <QuoteFormDialog
          mode="edit"
          quote={quote}
          open
          onOpenChange={(o) => (o ? undefined : setDialog(null))}
        />
      ) : null}
      {dialog === "accept" ? (
        <AcceptQuoteDialog
          quote={quote}
          currency={company?.currency}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "reject" ? (
        <RejectQuoteDialog quote={quote} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
