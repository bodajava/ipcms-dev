import { useTranslations } from "next-intl";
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

const rows = [
  { customer: "Nile Towers", site: "Building A — Roof", service: "Rodent control", technician: "Karim S.", status: "scheduled", date: "2026-08-18" },
  { customer: "Delta Foods Factory", site: "Warehouse 2", service: "Fumigation", technician: "Mona A.", status: "completed", date: "2026-08-17" },
  { customer: "Al Rehab Villas", site: "Villa 14", service: "Termite inspection", technician: "Youssef M.", status: "overdue", date: "2026-08-15" },
  { customer: "Cairo Grand Museum", site: "East Wing", service: "Preventive treatment", technician: "Karim S.", status: "scheduled", date: "2026-08-19" },
] as const;

const statusVariant: Record<string, "default" | "secondary" | "destructive"> = {
  scheduled: "secondary",
  completed: "default",
  overdue: "destructive",
};

export function RecentVisitsTable() {
  const t = useTranslations("dashboard.recentVisits");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.customer")}</TableHead>
              <TableHead>{t("columns.site")}</TableHead>
              <TableHead>{t("columns.service")}</TableHead>
              <TableHead>{t("columns.technician")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead className="text-end">{t("columns.date")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <TableRow key={i}>
                <TableCell className="font-medium">{row.customer}</TableCell>
                <TableCell className="text-muted-foreground">{row.site}</TableCell>
                <TableCell className="text-muted-foreground">{row.service}</TableCell>
                <TableCell className="text-muted-foreground">{row.technician}</TableCell>
                <TableCell>
                  <Badge variant={statusVariant[row.status]}>
                    {t(`status.${row.status}`)}
                  </Badge>
                </TableCell>
                <TableCell className="text-end tabular-nums text-muted-foreground">
                  {row.date}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
