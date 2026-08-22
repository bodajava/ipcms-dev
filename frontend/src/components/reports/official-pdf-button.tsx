"use client";

import { FileDown, LoaderCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { createOfficialReportPdf, type OfficialReportPdfPayload } from "@/lib/api";
import { Button } from "@/components/ui/button";

export function OfficialPdfButton({
  payload,
  filename,
  disabled,
  size = "sm",
}: {
  payload: Omit<OfficialReportPdfPayload, "locale">;
  filename: string;
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("reports.pdf");
  const locale = useLocale() as "ar" | "en";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setLoading(true);
    setError(false);
    try {
      const blob = await createOfficialReportPdf({ ...payload, locale });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${filename}.pdf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {error ? <span className="text-xs text-destructive">{t("error")}</span> : null}
      <Button type="button" size={size} variant="outline" disabled={disabled || loading} onClick={download}>
        {loading ? <LoaderCircle className="size-4 animate-spin" /> : <FileDown className="size-4" />}
        {loading ? t("preparing") : t("download")}
      </Button>
    </div>
  );
}
