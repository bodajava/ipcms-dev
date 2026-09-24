"use client";

import { useTranslations } from "next-intl";
import type { AgingReport, AgingRow } from "@/lib/api";
import { Amount, useMoney } from "@/components/finance/finance-ui";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";
import { Panel } from "@/components/reports/panel";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const BUCKETS = ["notDue", "d1_30", "d31_60", "d61_90", "d90plus"] as const;

/**
 * An aging report (أعمار الديون): one row per customer or supplier, one
 * column per lateness bucket, and a totals row. Used for both receivables
 * and payables.
 */
export function AgingTable({
  title,
  partyLabel,
  data,
  isLoading,
  error,
  filename,
  action,
  onOpen,
  openLabel,
}: {
  title: string;
  partyLabel: string;
  data: AgingReport | undefined;
  isLoading: boolean;
  error: unknown;
  filename: string;
  action?: React.ReactNode;
  onOpen?: (row: AgingRow) => void;
  openLabel?: string;
}) {
  const t = useTranslations("finance.aging");
  const tCommon = useTranslations("finance.common");
  const money = useMoney();

  return (
    <Panel
      title={title}
      isLoading={isLoading}
      error={error}
      isEmpty={!data?.rows.length}
      emptyLabel={tCommon("empty")}
      action={
        <div className="flex flex-wrap items-end gap-2">
          {action}
          {data ? (
            <OfficialPdfButton
              filename={filename}
              payload={{
                title,
                subtitle: `${tCommon("asOf")} ${data.asOf}`,
                summary: BUCKETS.map((b) => ({ label: t(b), value: money(data.totals[b]) })),
                columns: [
                  { key: "name", label: partyLabel },
                  ...BUCKETS.map((b) => ({ key: b, label: t(b) })),
                  { key: "total", label: t("total") },
                ],
                rows: [
                  ...data.rows.map((r) => ({
                    name: r.name,
                    ...Object.fromEntries(BUCKETS.map((b) => [b, money(r[b])])),
                    total: money(r.total),
                  })),
                  {
                    name: t("totals"),
                    ...Object.fromEntries(BUCKETS.map((b) => [b, money(data.totals[b])])),
                    total: money(data.totals.total),
                  },
                ],
              }}
            />
          ) : null}
        </div>
      }
    >
      {data ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{partyLabel}</TableHead>
              {BUCKETS.map((b) => (
                <TableHead key={b} className="text-end whitespace-nowrap">
                  {t(b)}
                </TableHead>
              ))}
              <TableHead className="text-end">{t("total")}</TableHead>
              {onOpen ? <TableHead /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.name}</TableCell>
                {BUCKETS.map((b) => (
                  <TableCell
                    key={b}
                    className={`text-end ${b === "d90plus" && Number(r[b]) > 0 ? "text-destructive" : ""}`}
                  >
                    {Number(r[b]) ? <Amount value={r[b]} /> : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
                <TableCell className="text-end">
                  <Amount value={r.total} strong />
                </TableCell>
                {onOpen ? (
                  <TableCell className="text-end">
                    <Button size="sm" variant="outline" onClick={() => onOpen(r)}>
                      {openLabel}
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">{t("totals")}</TableCell>
              {BUCKETS.map((b) => (
                <TableCell key={b} className="text-end">
                  <Amount value={data.totals[b]} strong />
                </TableCell>
              ))}
              <TableCell className="text-end">
                <Amount value={data.totals.total} strong />
              </TableCell>
              {onOpen ? <TableCell /> : null}
            </TableRow>
          </TableFooter>
        </Table>
      ) : null}
    </Panel>
  );
}
