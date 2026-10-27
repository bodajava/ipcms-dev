"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getCompanyProfile, type QuoteDetail } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";

/** The company profile hardly ever changes; one fetch per session is plenty. */
export function useCompanyProfile() {
  return useQuery({
    queryKey: ["reference-data", "company"],
    queryFn: getCompanyProfile,
    staleTime: Infinity,
  });
}

export function useQuoteMoney(currency?: string) {
  const locale = useLocale();
  const fmt = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", {
    style: "currency",
    currency: currency || "EGP",
  });
  return (v: string | number) => fmt.format(Number(v));
}

/**
 * The quotation as the customer receives it: letterhead, who it is for, the
 * priced lines, the totals, the terms, and (on paper only) the signature
 * boxes. The same <article> is the screen view and the printed page; the
 * shell and the side panels carry print:hidden around it.
 */
export function QuoteDocument({ quote }: { quote: QuoteDetail }) {
  const t = useTranslations("quotes.detail");
  const tFacility = useTranslations("sites.form.facilityTypes");
  const locale = useLocale();
  const { data: company } = useCompanyProfile();
  const money = useQuoteMoney(company?.currency);
  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const date = (v: string | null | undefined) =>
    v
      ? new Date(v).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : "—";

  const companyName = company ? (locale === "ar" ? company.nameAr : company.nameEn) : "";
  const contact = quote.customer.contacts.find((c) => c.isPrimary) ?? quote.customer.contacts[0];
  const anyLineDiscount = quote.lines.some((l) => Number(l.discountRate) > 0);
  const discountTotal = Number(quote.discountTotal);
  const extra = Number(quote.discountAmount);
  const lineDiscounts = Number(quote.lineDiscounts);

  return (
    <article className="grid gap-6 rounded-xl border bg-card p-4 text-card-foreground sm:p-6 print:border-0 print:bg-white print:p-0 print:text-black">
      {/* Letterhead */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="grid min-w-0 gap-1">
          <p className="text-lg font-semibold">{companyName}</p>
          <div className="grid gap-0.5 text-xs text-muted-foreground print:text-neutral-600">
            {company?.taxNumber ? (
              <span>
                {t("taxNumber")}: <bdi dir="ltr">{company.taxNumber}</bdi>
              </span>
            ) : null}
            {company?.phone ? <bdi dir="ltr">{company.phone}</bdi> : null}
            {company?.address || company?.city ? (
              <span>{[company.address, company.city].filter(Boolean).join("، ")}</span>
            ) : null}
          </div>
        </div>
        <div className="grid gap-1 text-end">
          <p className="text-xl font-bold tracking-tight">{t("docTitle")}</p>
          <p className="font-mono text-sm">
            <bdi>{quote.reference}</bdi>
          </p>
        </div>
      </header>

      {quote.title ? (
        <p className="text-base font-medium">
          <span className="text-muted-foreground">{t("subject")}: </span>
          {quote.title}
        </p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label={t("issueDate")} value={date(quote.createdAt)} />
        <Fact
          label={t("validUntil")}
          value={quote.validUntil ? date(quote.validUntil) : t("noExpiry")}
        />
        <Fact label={t("preparedBy")} value={quote.createdBy?.fullName ?? "—"} />
        {quote.inspection ? (
          <Fact
            label={t("inspection")}
            value={`${quote.inspection.reference} · ${date(
              quote.inspection.completedAt ?? quote.inspection.scheduledAt,
            )}`}
          />
        ) : null}
      </dl>

      <div className="grid gap-4 sm:grid-cols-2 print:grid-cols-2">
        <section className="grid content-start gap-1 rounded-lg bg-muted/50 p-3 text-sm print:bg-transparent print:p-0">
          <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("billTo")}</h3>
          <p className="font-medium">{quote.customer.name}</p>
          <p className="font-mono text-xs text-muted-foreground">
            <bdi>{quote.customer.code}</bdi>
          </p>
          {quote.customer.taxNumber ? (
            <p className="text-xs">
              {t("taxNumber")}: <bdi dir="ltr">{quote.customer.taxNumber}</bdi>
            </p>
          ) : null}
          {contact ? (
            <p className="text-xs">
              {t("contact")}: {contact.name} · <bdi dir="ltr">{contact.phone}</bdi>
              {contact.email ? (
                <>
                  {" "}
                  · <bdi dir="ltr">{contact.email}</bdi>
                </>
              ) : null}
            </p>
          ) : null}
        </section>
        <section className="grid content-start gap-1 rounded-lg bg-muted/50 p-3 text-sm print:bg-transparent print:p-0">
          <h3 className="text-xs font-medium text-muted-foreground uppercase">{t("site")}</h3>
          {quote.site ? (
            <>
              <p className="font-medium">{quote.site.name}</p>
              <p className="text-xs">
                {[quote.site.address, quote.site.city].filter(Boolean).join("، ")}
              </p>
              {quote.site.facilityType ? (
                <p className="text-xs text-muted-foreground">{tFacility(quote.site.facilityType)}</p>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground">{t("noSite")}</p>
          )}
          {quote.inspection?.overallSeverity ? (
            <div className="pt-1">
              <StatusBadge value={quote.inspection.overallSeverity} namespace="severity" />
            </div>
          ) : null}
        </section>
      </div>

      {/* Lines */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th className="w-8 py-2 text-start font-medium">{t("lines.no")}</th>
              <th className="py-2 text-start font-medium">{t("lines.service")}</th>
              <th className="py-2 text-end font-medium">{t("lines.area")}</th>
              <th className="py-2 text-end font-medium">{t("lines.qty")}</th>
              <th className="py-2 text-end font-medium">{t("lines.unitPrice")}</th>
              {anyLineDiscount ? (
                <th className="py-2 text-end font-medium">{t("lines.discount")}</th>
              ) : null}
              <th className="py-2 text-end font-medium">{t("lines.total")}</th>
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((l, i) => (
              <tr key={l.id} className="border-b align-top last:border-0 break-inside-avoid">
                <td className="py-2 tabular-nums">{i + 1}</td>
                <td className="py-2 pe-2">
                  <p className="font-medium">
                    {locale === "ar" ? l.serviceType.nameAr : l.serviceType.nameEn}
                  </p>
                  {l.description ? (
                    <p className="text-xs whitespace-pre-line text-muted-foreground">
                      {l.description}
                    </p>
                  ) : null}
                </td>
                <td className="py-2 text-end tabular-nums">
                  {l.areaSqm != null ? qty.format(Number(l.areaSqm)) : "—"}
                </td>
                <td className="py-2 text-end tabular-nums">{qty.format(Number(l.quantity))}</td>
                <td className="py-2 text-end tabular-nums">
                  <bdi dir="ltr">{money(l.unitPrice)}</bdi>
                </td>
                {anyLineDiscount ? (
                  <td className="py-2 text-end tabular-nums">
                    {Number(l.discountRate) > 0 ? `${qty.format(Number(l.discountRate))}%` : "—"}
                  </td>
                ) : null}
                <td className="py-2 text-end font-medium tabular-nums">
                  <bdi dir="ltr">{money(l.lineTotal)}</bdi>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals */}
      <dl className="ms-auto grid w-full max-w-sm gap-1 rounded-lg bg-muted/50 p-3 text-sm break-inside-avoid print:bg-transparent">
        {discountTotal > 0 ? (
          <>
            <TotalRow label={t("totals.gross")} value={money(quote.gross)} />
            {lineDiscounts > 0 ? (
              <TotalRow label={t("totals.lineDiscounts")} value={`−${money(lineDiscounts)}`} />
            ) : null}
            {extra > 0 ? (
              <TotalRow label={t("totals.extraDiscount")} value={`−${money(extra)}`} />
            ) : null}
          </>
        ) : null}
        <TotalRow label={t("totals.subtotal")} value={money(quote.subtotal)} />
        <TotalRow
          label={t("totals.vat", { rate: qty.format(Number(quote.taxRate)) })}
          value={money(quote.taxTotal)}
        />
        <div className="mt-1 flex justify-between gap-4 border-t pt-2 text-base font-semibold">
          <dt>{t("totals.total")}</dt>
          <dd className="tabular-nums">
            <bdi dir="ltr">{money(quote.total)}</bdi>
          </dd>
        </div>
      </dl>

      {quote.status === "REJECTED" && quote.rejectedReason ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm print:hidden">
          <p className="text-xs font-medium text-destructive">{t("rejectedReason")}</p>
          <p className="whitespace-pre-line">{quote.rejectedReason}</p>
        </div>
      ) : null}

      <Prose label={t("terms")} value={quote.terms} />
      <Prose label={t("notes")} value={quote.notes} />

      {/* Signature boxes, on paper only: the captured signature when there is
          one, blank lines to sign by hand when there is not. */}
      <div className="hidden grid-cols-2 gap-8 pt-8 break-inside-avoid print:grid">
        {(
          [
            ["CUSTOMER", t("signature.customer")],
            ["COMPANY", t("signature.company")],
          ] as const
        ).map(([party, heading]) => {
          const signed = quote.signatures.find((s) => s.party === party && !s.voidedAt);
          return (
            <div key={party} className="grid gap-4 text-sm">
              <p className="font-medium">{heading}</p>
              {signed ? (
                <div className="grid gap-2">
                  <div className="flex h-20 items-center justify-center border-b border-neutral-400">
                    {signed.imageDataUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- an inline data URL, not a remote image
                      <img src={signed.imageDataUrl} alt={signed.signerName} className="max-h-full max-w-full object-contain" />
                    ) : null}
                  </div>
                  <p className="text-xs">
                    {signed.signerName}
                    {signed.signerTitle ? ` · ${signed.signerTitle}` : ""}
                  </p>
                  <p className="text-xs text-neutral-600">{date(signed.signedAt)}</p>
                </div>
              ) : (
                [t("signature.name"), t("signature.signature"), t("signature.date")].map((f) => (
                  <p key={f} className="border-b border-neutral-400 pb-5 text-xs text-neutral-600">
                    {f}
                  </p>
                ))
              )}
            </div>
          );
        })}
      </div>
    </article>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">
        <bdi dir="ltr">{value}</bdi>
      </dd>
    </div>
  );
}

/** Terms and notes keep the line breaks they were typed with. */
function Prose({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <section className="grid gap-1 break-inside-avoid">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      <p className="text-sm whitespace-pre-line">{value}</p>
    </section>
  );
}
