import { Card, CardContent } from "@/components/ui/card";

type Tone = "warning" | "danger";

const VALUE_TONE: Record<Tone, string> = {
  warning: "text-[var(--status-warning)]",
  danger: "text-destructive",
};

/**
 * One figure with its label and an optional hint, for the per-customer and
 * per-employee dashboards. A tone is only for a figure that is non-zero and
 * needs attention; pass none otherwise.
 */
export function KpiTile({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: Tone;
}) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="grid gap-1 px-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className={`truncate text-xl font-semibold tabular-nums ${tone ? VALUE_TONE[tone] : ""}`}>{value}</p>
        {hint ? <p className="truncate text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}
