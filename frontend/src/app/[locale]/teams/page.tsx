"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserMinus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getTeams, removeTeamMember, type TeamRow } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { ListPdfExportButton } from "@/components/reports/list-pdf-export";
import type { Column } from "@/components/dashboard/data-table";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewTeamDialog, AddMemberDialog } from "@/components/forms/team-dialogs";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function TeamsPage() {
  const t = useTranslations("teams");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [addingTo, setAddingTo] = useState<TeamRow | null>(null);
  const { user } = useAuth();
  const mayManage = can(user, "teams.write");

  const { data, isLoading, error } = useQuery({
    queryKey: ["teams"],
    queryFn: getTeams,
  });

  const remove = useMutation({
    mutationFn: ({ teamId, userId }: { teamId: string; userId: string }) =>
      removeTeamMember(teamId, userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["teams"] }),
  });

  const tPdf = useTranslations("teams.pdf");
  const teamColumns: Column<TeamRow>[] = [
    { header: tPdf("team"), cell: (r) => r.name, exportWidth: 1.2 },
    { header: tPdf("branch"), cell: (r) => (r.branch ? (locale === "ar" ? r.branch.nameAr : r.branch.nameEn) : "—") },
    { header: tPdf("members"), cell: (r) => r.members.map((m) => m.user.fullName).join("، "), exportWidth: 3 },
    { header: tPdf("count"), cell: (r) => r.members.length, align: "end" },
    { header: tPdf("visits"), cell: (r) => r._count.visits, align: "end" },
    { header: tPdf("state"), cell: (r) => (r.isActive ? tPdf("active") : tPdf("inactive")) },
  ];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex flex-wrap justify-end gap-2">
        {data?.length ? <ListPdfExportButton columns={teamColumns} rows={data} options={{}} /> : null}
        <NewTeamDialog />
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">{t("loading")}</p>}
      {error && <p className="text-sm text-destructive">{t("error")}</p>}
      {data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data?.map((team) => (
          <Card key={team.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
              <div className="grid gap-1">
                <CardTitle className="text-base">{team.name}</CardTitle>
                <span className="text-xs text-muted-foreground">
                  {t("visitCount", { count: team._count.visits })}
                </span>
                {team.branch ? <span className="text-xs text-muted-foreground">{locale === "ar" ? team.branch.nameAr : team.branch.nameEn}</span> : null}
              </div>
              {!team.isActive && <StatusBadge value="INACTIVE" />}
            </CardHeader>
            <CardContent className="grid gap-3">
              {team.members.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("noMembers")}</p>
              ) : (
                <ul className="grid gap-2">
                  {team.members.map((m) => (
                    <li
                      key={m.id}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span className="grid">
                        <span className="font-medium">{m.user.fullName}</span>
                        <span className="text-xs text-muted-foreground">
                          {t(`roles.${m.user.role.name}`)}
                        </span>
                      </span>
                      {mayManage && (
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={t("removeMember")}
                          disabled={remove.isPending}
                          onClick={() =>
                            remove.mutate({ teamId: team.id, userId: m.user.id })
                          }
                        >
                          <UserMinus className="size-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {mayManage && (
                <Button
                  size="sm"
                  variant="outline"
                  className="justify-self-start"
                  onClick={() => setAddingTo(team)}
                >
                  {t("addMember")}
                </Button>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {addingTo && (
        <AddMemberDialog team={addingTo} onClose={() => setAddingTo(null)} />
      )}
    </DashboardShell>
  );
}
