"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { OfficialReportPdfPayload } from "@/lib/api";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Shared chrome for the §17 documents that describe one record.
 *
 * They open from the row they belong to rather than from the reports page,
 * which is for company-wide figures — an inspection report is about that
 * inspection, and looking for it under Reports means already knowing which
 * one you want.
 *
 * Read-only by design: these are the documents a customer is shown, not
 * another place to edit the record.
 */
export function DocumentDialog({
  title,
  subtitle,
  isLoading,
  error,
  onClose,
  pdf,
  pdfFilename,
  children,
}: {
  title: string;
  subtitle?: string;
  isLoading?: boolean;
  error?: unknown;
  onClose: () => void;
  pdf?: Omit<OfficialReportPdfPayload, "locale">;
  pdfFilename?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("reports.document");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle && <DialogDescription>{subtitle}</DialogDescription>}
        </DialogHeader>

        <div className="grid gap-5 py-4">
          {isLoading && (
            <p className="text-sm text-muted-foreground">{t("loading")}</p>
          )}
          {error != null && (
            <p className="text-sm text-destructive">
              {t("error")}
            </p>
          )}
          {!isLoading && error == null && children}
        </div>

        <DialogFooter>
          {pdf && pdfFilename ? <OfficialPdfButton payload={pdf} filename={pdfFilename} disabled={isLoading || error != null} /> : null}
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A labelled block of prose, skipped entirely when there is nothing to say. */
export function Section({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  if (!value) return null;
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <p className="text-sm">{value}</p>
    </div>
  );
}

/** A small figure with its label, for the summary rows these documents open with. */
export function Figure({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | number;
  tone?: "danger" | "muted";
}) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={`text-lg font-semibold tabular-nums ${
          tone === "danger"
            ? "text-destructive"
            : tone === "muted"
              ? "text-muted-foreground"
              : ""
        }`}
      >
        {value}
      </span>
    </div>
  );
}
