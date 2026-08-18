import {
  AlertTriangle,
  CalendarCheck,
  ClipboardList,
  FileWarning,
  MessageCircleWarning,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const kpis = [
  { key: "visitsToday", value: 12, icon: CalendarCheck, tone: "default" },
  { key: "overdueVisits", value: 2, icon: AlertTriangle, tone: "danger" },
  { key: "newInspections", value: 5, icon: ClipboardList, tone: "default" },
  { key: "activeContracts", value: 148, icon: ShieldCheck, tone: "success" },
  { key: "expiringContracts", value: 7, icon: FileWarning, tone: "warning" },
  { key: "openComplaints", value: 3, icon: MessageCircleWarning, tone: "danger" },
] as const;

const toneClass: Record<string, string> = {
  default: "text-foreground",
  success: "text-[var(--status-success)]",
  warning: "text-[var(--status-warning)]",
  danger: "text-destructive",
};

export function KpiCards() {
  const t = useTranslations("dashboard.kpi");

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {kpis.map(({ key, value, icon: Icon, tone }) => (
        <Card key={key} className="gap-2 py-4">
          <CardHeader className="flex-row items-center justify-between px-4 pb-0">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t(key)}
            </CardTitle>
            <Icon className={`size-4 ${toneClass[tone]}`} />
          </CardHeader>
          <CardContent className="px-4">
            <span className="text-2xl font-semibold tabular-nums">{value}</span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
