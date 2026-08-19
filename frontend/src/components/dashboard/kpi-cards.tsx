"use client";

import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  HardHat,
  FileWarning,
  MessageCircleWarning,
  PackageX,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { getDashboardSummary, type DashboardSummary } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Tone = "default" | "success" | "warning" | "danger";

// Tone describes what a number would mean if it were non-zero. It is applied
// only when it actually is: "Overdue visits: 0" is the best possible reading
// of that card, and colouring it red every morning teaches people to ignore
// the colour on the morning it matters.
const RULE: Record<Tone, string> = {
  default: "bg-transparent",
  success: "bg-transparent",
  warning: "bg-[var(--status-warning)]",
  danger: "bg-destructive",
};

const VALUE_TONE: Record<Tone, string> = {
  default: "",
  success: "",
  warning: "text-[var(--status-warning)]",
  danger: "text-destructive",
};

const cards: {
  key: keyof DashboardSummary;
  icon: typeof CalendarCheck;
  tone: Tone;
  money?: boolean;
}[] = [
  { key: "visitsToday", icon: CalendarCheck, tone: "default" },
  { key: "techniciansOnDuty", icon: HardHat, tone: "default" },
  { key: "overdueVisits", icon: AlertTriangle, tone: "danger" },
  { key: "newInspections", icon: ClipboardList, tone: "default" },
  { key: "awaitingReview", icon: ClipboardCheck, tone: "warning" },
  { key: "activeContracts", icon: ShieldCheck, tone: "success" },
  { key: "expiringContracts", icon: FileWarning, tone: "warning" },
  { key: "openComplaints", icon: MessageCircleWarning, tone: "danger" },
  { key: "lowStockCount", icon: PackageX, tone: "warning" },
  { key: "outstandingAmount", icon: Wallet, tone: "default", money: true },
  { key: "overdueAmount", icon: Wallet, tone: "danger", money: true },
];

/**
 * A money figure with its piastres set back.
 *
 * The pounds are the number being read; the decimals are precision the eye
 * should be able to skip. Rendering them at the same weight makes every
 * figure longer than it is informative.
 */
function Money({ value }: { value: number }) {
  const [whole, fraction] = new Intl.NumberFormat("en-EG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(value)
    .split(".");

  // A round figure shows no decimals at all. Setting ".00" back in grey is
  // still ".00" on screen, which is the noise this was meant to remove.
  if (fraction === "00") return <>{whole}</>;

  return (
    <>
      {whole}
      <span className="text-[0.7em] font-semibold text-muted-foreground">
        .{fraction}
      </span>
    </>
  );
}

export function KpiCards() {
  const t = useTranslations("dashboard.kpi");
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["dashboard", "summary"],
    queryFn: getDashboardSummary,
  });

  if (isError) {
    const forbidden = (error as { status?: number } | null)?.status === 403;
    return (
      <p
        className={
          forbidden
            ? "rounded-md border border-dashed px-4 py-3 text-sm text-muted-foreground"
            : "rounded-md border border-destructive/40 px-4 py-3 text-sm text-destructive"
        }
      >
        {forbidden ? t("forbidden") : t("loadError")}
      </p>
    );
  }

  return (
    <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      {cards.map(({ key, icon: Icon, tone, money }) => {
        const raw = data ? Number(data[key]) : 0;
        const needsAttention =
          Boolean(data) && raw > 0 && (tone === "warning" || tone === "danger");

        return (
          <Card key={key} className="relative gap-2.5 overflow-hidden py-5">
            {/* Logical inset-inline-start, so the marker stays on the reading
                edge when the page flips to RTL. */}
            <span
              aria-hidden="true"
              className={`absolute inset-y-0 start-0 w-0.5 transition-colors ${
                needsAttention ? RULE[tone] : "bg-transparent"
              }`}
            />
            <CardHeader className="flex-row items-center justify-between gap-2 px-5 pb-0">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t(key)}
              </CardTitle>
              {/* Uniformly quiet: the icon is for locating a card, not for
                  signalling. Colour carries the signal. */}
              <Icon className="size-4 shrink-0 text-muted-foreground/60" />
            </CardHeader>
            <CardContent className="px-5">
              {isLoading || !data ? (
                <span className="block h-8 w-16 animate-pulse rounded bg-muted" />
              ) : (
                <span
                  className={`text-[1.75rem] leading-none font-bold tracking-tight tabular-nums ${
                    needsAttention ? VALUE_TONE[tone] : ""
                  }`}
                >
                  {money ? <Money value={raw} /> : data[key]}
                </span>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
