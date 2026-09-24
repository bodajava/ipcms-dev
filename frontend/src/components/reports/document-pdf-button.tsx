"use client";

import { useTranslations } from "next-intl";
import { downloadDocumentPdf } from "@/lib/api";
import { PdfButton } from "@/components/reports/official-pdf-button";

/**
 * The customer-facing invoice or quotation as a PDF. Unlike a list export it
 * is rendered by the server from the record itself, so what the customer
 * receives is always what the books say.
 */
export function DocumentPdfButton({
  kind,
  id,
  reference,
}: {
  kind: "invoice" | "quote";
  id: string;
  reference: string;
}) {
  const t = useTranslations("reports.pdf");
  return (
    <PdfButton
      filename={reference}
      label={t("document")}
      getBlob={(locale) => downloadDocumentPdf(kind, id, locale)}
    />
  );
}
