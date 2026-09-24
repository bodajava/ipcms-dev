"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getTechnicianPerformance } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Completion per technician (§17 تقرير أداء الفنيين).
 *
 * Completed out of assigned, not completed alone: two done out of two is a
 * different day from two out of nine, and the raw count hides which one it
 * was.
 */
export function TechnicianBoard() {
  const t = useTranslations("dashboard.technicians");
  const { user } = useAuth();
  // Each row opens that technician's dashboard, for those who may read it.
  const mayOpen = can(user, "staff.read");

  const { data, isLoading } = useQuery({
    queryKey: ["dashboard", "technician-performance"],
    queryFn: () => getTechnicianPerformance(30),
  });

  const rows = data ?? [];

  return (
    <Card className="gap-0">
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <span className="text-xs text-muted-foreground">{t("window")}</span>
      </CardHeader>
      <CardContent className="grid gap-3.5 pt-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        )}
        {!isLoading && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        )}
        {rows.map((row) => {
          const share =
            row.total > 0 ? Math.round((row.completed / row.total) * 100) : 0;
          return (
            <div key={row.technicianId} className="grid gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                {mayOpen ? (
                  <Link href={`/staff/view?id=${row.technicianId}`} className="truncate font-medium underline-offset-2 hover:underline">
                    {row.fullName}
                  </Link>
                ) : (
                  <span className="truncate font-medium">{row.fullName}</span>
                )}
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {t("outOf", { completed: row.completed, total: row.total })}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${share}%` }}
                  />
                </div>
                <span className="w-9 shrink-0 text-end text-xs font-medium tabular-nums">
                  {share}%
                </span>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
