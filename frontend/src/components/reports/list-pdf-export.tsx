"use client";

import { useLocale, useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import { createOfficialReportPdf, fetchAllPages, type Paginated } from "@/lib/api";
import { cellText } from "@/lib/pdf";
import { PdfButton } from "@/components/reports/official-pdf-button";
import { usePageTitle } from "@/components/dashboard/page-title";
import { usePathname } from "@/i18n/navigation";
import type { Column } from "@/components/dashboard/data-table";

const MAX_ROWS = 2000;

export interface ListPdfExportOptions<T> {
  /** Defaults to the page title. */
  title?: string;
  subtitle?: string;
  filename?: string;
  /** Fetch one page of the full list; without it, the rows on screen go. */
  fetchPage?: (page: number, pageSize: number) => Promise<Paginated<T>>;
  summary?: { label: string; value: string }[];
}

/** Columns a PDF can carry: headed, and not marked as screen-only. */
export function exportableColumns<T>(columns: Column<T>[]) {
  return columns.filter((c) => !c.noExport && c.header.trim() !== "");
}

/**
 * "Export PDF" for a list. It gathers every page (or the rows on screen),
 * then renders the same column cells the table uses into a hidden table and
 * reads their text, so the PDF says exactly what the screen says: the
 * translated status, the formatted money, the Arabic or English name. A
 * column can override that with `exportValue`.
 */
export function ListPdfExportButton<T>({
  columns,
  rows,
  options,
}: {
  columns: Column<T>[];
  rows: T[];
  options: ListPdfExportOptions<T>;
}) {
  const t = useTranslations("reports.pdf");
  const locale = useLocale();
  const page = usePageTitle();
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [pending, setPending] = useState<{
    rows: T[];
    resolve: (texts: string[][]) => void;
  } | null>(null);
  const hiddenRef = useRef<HTMLTableSectionElement>(null);
  const cols = exportableColumns(columns);
  const title = options.title ?? page?.title ?? "";
  // The route names the file ("hr-leave.pdf"): titles are often
  // Arabic, which browsers will not use as a download name.
  const pathname = usePathname();
  const routeName = pathname.replace(/^\/+|\/+$/g, "").replace(/\//g, "-") || "list";
  const fmt = new Intl.NumberFormat(locale);

  // Once the hidden rows are committed, read their text and hand it back.
  useLayoutEffect(() => {
    if (!pending || !hiddenRef.current) return;
    const texts = Array.from(hiddenRef.current.rows).map((tr) =>
      Array.from(tr.cells).map((td) => cellText(td)),
    );
    const { resolve } = pending;
    setPending(null);
    resolve(texts);
  }, [pending]);

  function renderToText(list: T[]) {
    return new Promise<string[][]>((resolve) => setPending({ rows: list, resolve }));
  }

  async function getBlob(pdfLocale: "ar" | "en") {
    let list = rows;
    let total = rows.length;
    let truncated = false;
    try {
      if (options.fetchPage) {
        const all = await fetchAllPages(options.fetchPage, {
          max: MAX_ROWS,
          onProgress: (loaded, of) => setProgress({ loaded, total: of }),
        });
        list = all.items;
        total = all.total;
        truncated = all.truncated;
      }
      const texts = await renderToText(list);
      const payloadRows = list.map((row, r) => {
        const out: Record<string, string | number | null | undefined> = {};
        cols.forEach((c, i) => {
          out[`c${i}`] = c.exportValue ? c.exportValue(row) : texts[r]?.[i] || null;
        });
        return out;
      });
      return await createOfficialReportPdf({
        locale: pdfLocale,
        title,
        subtitle: options.subtitle,
        summary: options.summary,
        columns: cols.map((c, i) => ({
          key: `c${i}`,
          label: c.header,
          ...(c.align === "end" ? { align: "end" as const } : {}),
          ...(c.exportWidth ? { width: c.exportWidth } : {}),
        })),
        rows: payloadRows,
        recordCount: list.length,
        ...(truncated ? { truncatedFrom: total } : {}),
      });
    } finally {
      setProgress(null);
    }
  }

  return (
    <>
      <PdfButton
        filename={options.filename ?? routeName}
        label={t("export")}
        progressLabel={
          progress
            ? t("collecting", { loaded: fmt.format(progress.loaded), total: fmt.format(progress.total) })
            : null
        }
        disabled={!cols.length}
        getBlob={getBlob}
      />
      {pending ? (
        <table hidden aria-hidden="true">
          <tbody ref={hiddenRef}>
            {pending.rows.map((row, r) => (
              <tr key={r}>
                {cols.map((c, i) => (
                  <td key={i}>{c.exportValue ? null : c.cell(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
