"use client";

import { FileDown, LoaderCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { createOfficialReportPdf, type OfficialReportPdfPayload } from "@/lib/api";
import { downloadBlob, safeFilename } from "@/lib/pdf";
import { Button } from "@/components/ui/button";

export type PdfPayload = Omit<OfficialReportPdfPayload, "locale">;

/**
 * The one download button behind every PDF in the app: it asks for the file
 * in the current locale, shows progress, and saves it. What the PDF contains
 * comes from `getBlob`.
 */
export function PdfButton({
  filename,
  getBlob,
  label,
  progressLabel,
  disabled,
  size = "sm",
  variant = "outline",
  iconOnly = false,
}: {
  filename: string;
  getBlob: (locale: "ar" | "en") => Promise<Blob>;
  label?: string;
  progressLabel?: string | null;
  disabled?: boolean;
  size?: "sm" | "default" | "icon-sm";
  variant?: "outline" | "ghost" | "secondary";
  iconOnly?: boolean;
}) {
  const t = useTranslations("reports.pdf");
  const locale = useLocale() as "ar" | "en";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setLoading(true);
    setError(false);
    try {
      downloadBlob(await getBlob(locale), safeFilename(filename));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const text = loading ? (progressLabel ?? t("preparing")) : (label ?? t("download"));
  return (
    <div className="flex items-center gap-2">
      {error ? <span className="text-xs text-destructive">{t("error")}</span> : null}
      <Button
        type="button"
        size={size}
        variant={variant}
        disabled={disabled || loading}
        onClick={download}
        aria-label={iconOnly ? text : undefined}
        title={iconOnly ? text : undefined}
      >
        {loading ? <LoaderCircle className="size-4 animate-spin" /> : <FileDown className="size-4" />}
        {iconOnly ? null : text}
      </Button>
    </div>
  );
}

/**
 * An "official report" PDF from data already on screen. Pass `payload`, or
 * `buildPayload` when the rows have to be gathered first (a whole list).
 */
export function OfficialPdfButton({
  payload,
  buildPayload,
  filename,
  disabled,
  size = "sm",
  label,
  progressLabel,
}: {
  payload?: PdfPayload;
  buildPayload?: () => Promise<PdfPayload>;
  filename: string;
  disabled?: boolean;
  size?: "sm" | "default";
  label?: string;
  progressLabel?: string | null;
}) {
  return (
    <PdfButton
      filename={filename}
      size={size}
      disabled={disabled || (!payload && !buildPayload)}
      label={label}
      progressLabel={progressLabel}
      getBlob={async (locale) => {
        const body = payload ?? (await buildPayload!());
        return createOfficialReportPdf({ ...body, locale });
      }}
    />
  );
}
