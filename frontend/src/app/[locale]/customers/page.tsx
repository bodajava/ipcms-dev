"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getCustomers, type CustomerRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { CustomerHistoryDialog } from "@/components/reports/customer-history-dialog";
import { ProfitabilityDialog } from "@/components/dashboard/profitability-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { Input } from "@/components/ui/input";
import { NewCustomerDialog } from "@/components/forms/new-customer-dialog";
import { CustomerFileDialog } from "@/components/forms/customer-file-dialog";
import { Link } from "@/i18n/navigation";

export default function CustomersPage() {
  const t = useTranslations("customers");
  const tType = useTranslations("customerType");
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<CustomerRow | null>(null);
  const [q, setQ] = useState("");
  const [opening, setOpening] = useState<CustomerRow | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["customers", page, q],
    queryFn: () => getCustomers(page, q),
    placeholderData: keepPreviousData,
  });

  const [profiling, setProfiling] = useState<CustomerRow | null>(null);
  const { user } = useAuth();
  // Cost and margin are finance's to see, not everyone's.
  const mayseeMoney = can(user, "reports.profitability");

  const columns: Column<CustomerRow>[] = [
    { header: t("columns.code"), cell: (r) => r.code, className: "font-mono text-xs" },
    {
      header: t("columns.name"),
      cell: (r) => (
        <Link href={`/customers/view?id=${r.id}`} className="underline-offset-2 hover:underline">
          {r.name}
        </Link>
      ),
      exportValue: (r) => r.name,
      className: "font-medium",
    },
    { header: t("columns.type"), cell: (r) => tType(r.type) },
    {
      header: t("columns.contact"),
      cell: (r) => r.contacts[0]?.phone ?? "—",
      className: "text-muted-foreground tabular-nums",
    },
    { header: t("columns.sites"), cell: (r) => r._count.sites, align: "end" },
    { header: t("columns.contracts"), cell: (r) => r._count.contracts, align: "end" },
    ...(mayseeMoney
      ? [
          {
            header: t("columns.action"), noExport: true,
            align: "end" as const,
            cell: (r: CustomerRow) => (
              <Button size="sm" variant="outline" onClick={() => setProfiling(r)}>
                {t("profitabilityAction")}
              </Button>
            ),
          },
        ]
      : []),
    {
      header: t("columns.action"), noExport: true,
      align: "end",
      cell: (r) => (
        <div className="flex justify-end gap-2"><Button asChild size="sm" variant="secondary"><Link href={`/customers/view?id=${r.id}`}>{t("open360")}</Link></Button><Button size="sm" onClick={() => setOpening(r)}>{t("openAction")}</Button><Button size="sm" variant="outline" onClick={() => setHistory(r)}>{t("historyAction")}</Button></div>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          value={q}
          placeholder={t("searchPlaceholder")}
          className="max-w-sm"
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <NewCustomerDialog />
      </div>
      <DataTable exportPdf={{ fetchPage: (p, n) => getCustomers(p, q, n) }}
        rows={data?.items}
        columns={columns}
        rowKey={(r) => r.id}
        isLoading={isLoading}
        error={error}
        page={page}
        totalPages={data?.totalPages ?? 1}
        onPageChange={setPage}
      />
      {profiling && (
        <ProfitabilityDialog
          customer={profiling}
          onClose={() => setProfiling(null)}
        />
      )}
      {history && (
        <CustomerHistoryDialog
          customer={history}
          onClose={() => setHistory(null)}
        />
      )}
      {opening ? <CustomerFileDialog customer={opening} onClose={() => setOpening(null)} /> : null}
    </DashboardShell>
  );
}
