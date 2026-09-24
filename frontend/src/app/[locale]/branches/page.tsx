"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getBranches, updateBranch, type BranchRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { DataTable, type Column } from "@/components/dashboard/data-table";
import { BranchDialog } from "@/components/forms/branch-dialog";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/permissions";

export default function BranchesPage() {
  const t = useTranslations("branches");
  const locale = useLocale();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const mayManage = can(user, "branches.write");
  const { data, isLoading, error } = useQuery({
    queryKey: ["branches"],
    queryFn: getBranches,
  });
  const status = useMutation({
    mutationFn: (branch: BranchRow) =>
      updateBranch(branch.id, { isActive: !branch.isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["branches"] }),
  });

  const columns: Column<BranchRow>[] = [
    { header: t("columns.code"), cell: (row) => row.code, className: "font-mono text-xs" },
    {
      header: t("columns.name"),
      cell: (row) => (locale === "ar" ? row.nameAr : row.nameEn),
      className: "font-medium",
    },
    { header: t("columns.city"), cell: (row) => row.city ?? "—" },
    { header: t("columns.people"), cell: (row) => row._count.users, align: "end" },
    { header: t("columns.sites"), cell: (row) => row._count.sites, align: "end" },
    { header: t("columns.warehouses"), cell: (row) => row._count.warehouses, align: "end" },
    { header: t("columns.assets"), cell: (row) => row._count.assets, align: "end" },
    {
      header: t("columns.status"),
      cell: (row) => (row.isActive ? t("active") : t("inactive")),
    },
    ...(mayManage
      ? [
          {
            header: t("columns.action"), noExport: true,
            align: "end" as const,
            cell: (row: BranchRow) => (
              <div className="flex justify-end gap-2">
                <BranchDialog branch={row} />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={status.isPending}
                  onClick={() => status.mutate(row)}
                >
                  {row.isActive ? t("deactivate") : t("activate")}
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      {mayManage ? <div className="flex justify-end"><BranchDialog /></div> : null}
      <DataTable
        rows={data}
        columns={columns}
        rowKey={(row) => row.id}
        isLoading={isLoading}
        error={error}
      />
    </DashboardShell>
  );
}
