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

export default function CustomersPage() {
  const t = useTranslations("customers");
  const tType = useTranslations("customerType");
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<CustomerRow | null>(null);
  const [q, setQ] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["customers", page, q],
    queryFn: () => getCustomers(page, q),
    placeholderData: keepPreviousData,
  });

  const [profiling, setProfiling] = useState<CustomerRow | null>(null);
  const { user } = useAuth();
  // Cost and margin are finance's to see, not everyone's.
  const mayseeMoney = can(user?.role, "seeProfitability");

  const columns: Column<CustomerRow>[] = [
    { header: t("columns.code"), cell: (r) => r.code, className: "font-mono text-xs" },
    { header: t("columns.name"), cell: (r) => r.name, className: "font-medium" },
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
            header: t("columns.action"),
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
      header: t("columns.action"),
      align: "end",
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setHistory(r)}>
          {t("historyAction")}
        </Button>
      ),
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex items-center justify-between gap-4">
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
      <DataTable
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
    </DashboardShell>
  );
}
