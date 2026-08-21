"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getExpenses, type ExpenseRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewExpenseDialog } from "@/components/forms/expense-dialog";

export default function ExpensesPage() {
  const t = useTranslations("expenses");
  const locale = useLocale();
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ["expenses", page],
    queryFn: () => getExpenses(page),
    placeholderData: keepPreviousData,
  });

  const columns: Column<ExpenseRow>[] = [
    {
      header: t("columns.incurredOn"),
      cell: (r) =>
        new Date(r.incurredOn).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      className: "tabular-nums whitespace-nowrap",
    },
    {
      header: t("columns.category"),
      cell: (r) => <StatusBadge value={r.category} namespace="expenseCategory" />,
    },
    {
      header: t("columns.description"),
      cell: (r) => r.description,
      className: "max-w-md truncate",
    },
    {
      header: t("columns.against"),
      // An expense may name the van or project it plainly belongs to; most
      // are general and say so rather than showing a blank.
      cell: (r) =>
        r.asset?.name ?? r.project?.name ?? (
          <span className="text-muted-foreground">{t("general")}</span>
        ),
      className: "text-muted-foreground",
    },
    {
      header: t("columns.recordedBy"),
      cell: (r) => r.recordedBy.fullName,
      className: "text-muted-foreground",
    },
    {
      header: t("columns.amount"),
      cell: (r) =>
        new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
          Number(r.amount),
        ),
      align: "end",
      className: "font-medium tabular-nums",
    },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewExpenseDialog />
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
    </DashboardShell>
  );
}
