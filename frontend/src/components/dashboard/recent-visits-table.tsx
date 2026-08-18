"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getRecentVisits } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const statusVariant: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  SCHEDULED: "secondary",
  IN_PROGRESS: "default",
  COMPLETED: "default",
  MISSED: "destructive",
  CANCELLED: "outline",
};

export function RecentVisitsTable() {
  const t = useTranslations("dashboard.recentVisits");
  const tStatus = useTranslations("visitStatus");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["dashboard", "recent-visits"],
    queryFn: getRecentVisits,
  });
  const forbidden = (error as { status?: number } | null)?.status === 403;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-9 animate-pulse rounded bg-muted" />
            ))}
          </div>
        ) : forbidden ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("forbidden")}</p>
        ) : !data?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.reference")}</TableHead>
                <TableHead>{t("columns.customer")}</TableHead>
                <TableHead>{t("columns.site")}</TableHead>
                <TableHead>{t("columns.service")}</TableHead>
                <TableHead>{t("columns.technician")}</TableHead>
                <TableHead>{t("columns.status")}</TableHead>
                <TableHead className="text-end">{t("columns.date")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((visit) => (
                <TableRow key={visit.id}>
                  <TableCell className="font-mono text-xs">{visit.reference}</TableCell>
                  <TableCell className="font-medium">{visit.site.customer.name}</TableCell>
                  <TableCell className="text-muted-foreground">{visit.site.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {visit.serviceType
                      ? locale === "ar"
                        ? visit.serviceType.nameAr
                        : visit.serviceType.nameEn
                      : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {visit.technician?.fullName ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant[visit.status] ?? "secondary"}>
                      {tStatus(visit.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-end tabular-nums text-muted-foreground">
                    {new Date(visit.scheduledAt).toLocaleDateString(locale, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
