"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** A whole-pound amount, for report cards. */
export function Money({ value }: { value: string }) {
  const locale = useLocale();
  return (
    <span className="tabular-nums">
      {new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Number(value))}
    </span>
  );
}

/**
 * The card every report and financial statement sits in: a title, an
 * optional action (usually the PDF button), and the loading, 403, error and
 * empty states handled once. Shared by the reports and finance pages.
 */
export function Panel({
  title,
  isLoading,
  error,
  isEmpty,
  emptyLabel,
  action,
  children,
}: {
  title: string;
  isLoading: boolean;
  error: unknown;
  isEmpty?: boolean;
  emptyLabel?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useTranslations("reports");
  const forbidden = (error as { status?: number } | null)?.status === 403;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted" />
        ) : forbidden ? (
          <p className="py-6 text-sm text-muted-foreground">{t("forbidden")}</p>
        ) : error ? (
          <p className="py-6 text-sm text-destructive">{t("error")}</p>
        ) : isEmpty ? (
          <p className="py-6 text-sm text-muted-foreground">{emptyLabel ?? t("empty")}</p>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}
