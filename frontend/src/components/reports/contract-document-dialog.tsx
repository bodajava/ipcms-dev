"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getContractDocument, type ContractRow } from "@/lib/api";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { DocumentDialog, Section } from "@/components/reports/document-dialog";
import { SignatureBlock } from "@/components/signatures/signature-block";

// Signing is open while the contract is still in force (the server checks
// the same list).
const SIGNABLE = ["DRAFT", "ACTIVE", "SUSPENDED"];

/**
 * The contract as the customer signs it (§5): the parties, the period and
 * services, the scope and terms in full, and both signatures. Its PDF carries
 * the same text as flowing sections (terms are never cut off) and the
 * signature images, which the server reads itself.
 */
export function ContractDocumentDialog({
  contract,
  onClose,
}: {
  contract: Pick<ContractRow, "id" | "reference">;
  onClose: () => void;
}) {
  const t = useTranslations("contracts.document");
  const tFreq = useTranslations("frequency");
  const tStatus = useTranslations("status");
  const locale = useLocale();
  const queryKey = ["report", "contract", contract.id];
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => getContractDocument(contract.id),
  });

  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
  const money = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const serviceName = (s: { nameAr: string; nameEn: string }) => (locale === "ar" ? s.nameAr : s.nameEn);

  const title = t("title", { reference: contract.reference });
  const facts = data
    ? [
        { label: t("customer"), value: data.customer.name },
        { label: t("site"), value: [data.site.name, data.site.city].filter(Boolean).join(" · ") },
        { label: t("status"), value: tStatus(data.status) },
        { label: t("period"), value: `${date(data.startDate)} → ${date(data.endDate)}` },
        { label: t("frequency"), value: tFreq(data.frequency) },
        { label: t("visitsPerPeriod"), value: String(data.visitsPerPeriod) },
        { label: t("value"), value: money.format(Number(data.value)) },
        ...(data.quote ? [{ label: t("quote"), value: data.quote.reference }] : []),
      ]
    : [];

  return (
    <DocumentDialog
      title={title}
      subtitle={t("description")}
      isLoading={isLoading}
      error={error}
      onClose={onClose}
      pdfFilename={`contract-${contract.reference}`}
      pdf={
        data
          ? {
              title,
              subtitle: data.customer.name,
              summary: facts,
              columns: [],
              rows: [],
              sections: [
                { title: t("services"), body: data.services.map(serviceName).join("\n") },
                { title: t("scope"), body: data.scope ?? "" },
                { title: t("terms"), body: data.terms ?? "" },
              ],
              signaturesOf: { subject: "CONTRACT", subjectId: data.id },
            }
          : undefined
      }
    >
      {data ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2">
            {facts.map((f) => (
              <div key={f.label} className="grid gap-0.5">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd className="text-sm font-medium">
                  {f.label === t("status") ? <StatusBadge value={data.status} /> : f.value}
                </dd>
              </div>
            ))}
          </dl>
          {data.services.length ? (
            <div className="grid gap-1">
              <span className="text-xs font-medium text-muted-foreground">{t("services")}</span>
              <ul className="flex flex-wrap gap-2 text-sm">
                {data.services.map((s) => (
                  <li key={s.code} className="rounded-full border px-2 py-0.5">
                    {serviceName(s)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <Section label={t("scope")} value={data.scope} />
          <div className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t("terms")}</span>
            <p className="text-sm whitespace-pre-line">{data.terms || t("noTerms")}</p>
          </div>
          <SignatureBlock
            subject="CONTRACT"
            subjectId={data.id}
            signatures={data.signatures}
            expectedParties={["CUSTOMER", "COMPANY"]}
            signable={SIGNABLE.includes(data.status)}
            defaultSignerName={data.defaultSigner?.name}
            defaultSignerTitle={data.defaultSigner?.title}
            summary={
              <span>
                {title} · {data.customer.name} · {money.format(Number(data.value))}
              </span>
            }
            invalidate={[queryKey, ["contracts"]]}
          />
        </>
      ) : null}
    </DocumentDialog>
  );
}
