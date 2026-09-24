"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ListPdfExportButton,
  type ListPdfExportOptions,
} from "@/components/reports/list-pdf-export";

export interface Column<T> {
  header: string;
  cell: (row: T) => React.ReactNode;
  align?: "start" | "end";
  className?: string;
  /**
   * The value the PDF export prints. Without it the export prints the cell's
   * visible text, which is right for almost every column.
   */
  exportValue?: (row: T) => string | number | null | undefined;
  /** Relative width of the column in the PDF (default 1). */
  exportWidth?: number;
  /** Screen-only (actions). Columns with an empty header are left out too. */
  noExport?: boolean;
}

interface DataTableProps<T> {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  isLoading?: boolean;
  error?: unknown;
  page?: number;
  totalPages?: number;
  onPageChange?: (page: number) => void;
  emptyMessage?: string;
  /**
   * The list's "Export PDF". On by default for the rows on screen, headed
   * with the page title; pass `fetchPage` to export the whole list, or
   * `false` to hide it.
   */
  exportPdf?: false | ListPdfExportOptions<T>;
}

// One table for every module list: handles loading skeletons, the 403 case,
// the empty case and paging, so a module page is just columns + a query.
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  isLoading,
  error,
  page = 1,
  totalPages = 1,
  onPageChange,
  emptyMessage,
  exportPdf = {},
}: DataTableProps<T>) {
  const t = useTranslations("table");
  const status = (error as { status?: number } | null)?.status;

  return (
    <Card>
      <CardContent className="overflow-x-auto">
        {isLoading ? (
          <div className="space-y-2 py-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-9 animate-pulse rounded bg-muted" />
            ))}
          </div>
        ) : status === 403 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t("forbidden")}
          </p>
        ) : error ? (
          <p className="py-10 text-center text-sm text-destructive">{t("error")}</p>
        ) : !rows?.length ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {emptyMessage ?? t("empty")}
          </p>
        ) : (
          <>
            {exportPdf ? (
              <div className="flex justify-end pb-2">
                <ListPdfExportButton columns={columns} rows={rows} options={exportPdf} />
              </div>
            ) : null}
            <Table>
              <TableHeader>
                <TableRow>
                  {columns.map((col, i) => (
                    <TableHead
                      key={i}
                      className={col.align === "end" ? "text-end" : undefined}
                    >
                      {col.header}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={rowKey(row)}>
                    {columns.map((col, i) => (
                      <TableCell
                        key={i}
                        className={[
                          col.align === "end" ? "text-end" : "",
                          col.className ?? "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {col.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {totalPages > 1 && onPageChange && (
              <div className="flex items-center justify-between gap-4 pt-4">
                <span className="text-sm text-muted-foreground">
                  {t("pageOf", { page, totalPages })}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => onPageChange(page - 1)}
                  >
                    {t("previous")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => onPageChange(page + 1)}
                  >
                    {t("next")}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
