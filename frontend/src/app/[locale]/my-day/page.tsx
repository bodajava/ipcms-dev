"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigation, Clock, MapPin, Play, ClipboardCheck, Radar, Receipt } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getMyDay, startWorkOrder, type MyDayVisit } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { useAuth } from "@/components/auth-provider";
import { Link } from "@/i18n/navigation";
import { can } from "@/lib/permissions";
import { RequireAuth } from "@/components/auth/require-auth";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/auth/user-menu";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { CompleteVisitDialog } from "@/components/field/complete-visit-dialog";
import { DeviceChecksDialog } from "@/components/field/device-checks-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ListPdfExportButton } from "@/components/reports/list-pdf-export";
import type { Column } from "@/components/dashboard/data-table";

/**
 * The technician's phone screen (manual §9): today's work and nothing else.
 *
 * Deliberately not wrapped in DashboardShell — a technician in the field does
 * not need the ten-item management sidebar, and the manual describes this
 * view as "simple and fast, showing only today's visits".
 */
export default function MyDayPage() {
  const t = useTranslations("field.myDay");
  const { user } = useAuth();

  return (
    <RequireAuth>
      <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold">{t("title")}</h1>
            <TodayLabel />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {can(user, "expenses.submit") ? (
              <Link
                href="/expenses"
                className="inline-flex size-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t("expenses")}
                title={t("expenses")}
              >
                <Receipt className="size-5" />
              </Link>
            ) : null}
            <LocaleSwitcher />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main className="flex flex-1 flex-col gap-4 p-4">
          <VisitList key={user?.id} />
        </main>
      </div>
    </RequireAuth>
  );
}

/**
 * Today's date. Null until the client resolves it (see useToday), so the line
 * reserves its height rather than shifting the header when it arrives.
 */
function TodayLabel() {
  const locale = useLocale();
  const today = useToday();

  return (
    <p className="min-h-5 truncate text-sm text-muted-foreground">
      {today
        ? today.toLocaleDateString(locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
          })
        : ""}
    </p>
  );
}

function VisitList() {
  const t = useTranslations("field.myDay");
  const { data, isLoading, error } = useQuery({
    queryKey: ["my-day"],
    queryFn: () => getMyDay(),
  });

  if (isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-32 animate-pulse rounded-lg bg-muted" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <p className="rounded-md border border-destructive/40 px-4 py-3 text-sm text-destructive">
        {t("loadError")}
      </p>
    );
  }

  if (!data?.length) {
    return (
      <div className="rounded-lg border border-dashed py-16 text-center">
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t("count", { count: data.length })}
        </p>
        <JobSheetPdf visits={data} />
      </div>
      {data.map((visit) => (
        <VisitCard key={visit.id} visit={visit} />
      ))}
    </>
  );
}

/** Today's visits as a printable job sheet, in the order they are booked. */
function JobSheetPdf({ visits }: { visits: MyDayVisit[] }) {
  const t = useTranslations("field.myDay.pdf");
  const tKind = useTranslations("visitKind");
  const tStatus = useTranslations("status");
  const locale = useLocale();
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const columns: Column<MyDayVisit>[] = [
    { header: t("time"), cell: (v) => time(v.scheduledAt), exportWidth: 0.7 },
    { header: t("reference"), cell: (v) => v.reference },
    { header: t("customer"), cell: (v) => v.site.customer.name },
    { header: t("site"), cell: (v) => v.site.name },
    { header: t("address"), cell: (v) => [v.site.address, v.site.city].filter(Boolean).join("، "), exportWidth: 1.8 },
    { header: t("kind"), cell: (v) => tKind(v.kind) },
    { header: t("status"), cell: (v) => tStatus(v.status) },
  ];
  return <ListPdfExportButton columns={columns} rows={visits} options={{ title: t("title") }} />;
}

function VisitCard({ visit }: { visit: MyDayVisit }) {
  const t = useTranslations("field.myDay");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [completing, setCompleting] = useState(false);
  const [checking, setChecking] = useState(false);
  const deviceCount = visit.site._count?.devices ?? 0;
  const devicesChecked = visit.workOrder?._count?.deviceReadings ?? 0;
  // Coordinates, when the site has them, beat an address a maps app has to
  // guess at — and they reach the gate of a plant in an industrial zone.
  const destination =
    visit.site.latitude != null && visit.site.longitude != null
      ? `${visit.site.latitude},${visit.site.longitude}`
      : `${visit.site.address}, ${visit.site.city}`;

  const start = useMutation({
    mutationFn: () => startWorkOrder(visit.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-day"] }),
  });

  const workOrderId = visit.workOrder?.id ?? start.data?.id;
  const started = !!workOrderId;

  const service = visit.serviceType
    ? locale === "ar"
      ? visit.serviceType.nameAr
      : visit.serviceType.nameEn
    : null;

  return (
    <Card>
      <CardHeader className="gap-1">
        <div className="flex items-start justify-between gap-3">
          <CardTitle className="text-base">{visit.site.customer.name}</CardTitle>
          <StatusBadge value={visit.status} />
        </div>
        <p className="font-mono text-xs text-muted-foreground">{visit.reference}</p>
      </CardHeader>

      <CardContent className="grid gap-3">
        <div className="grid gap-1.5 text-sm">
          <p className="flex items-center gap-2">
            <Clock className="size-4 shrink-0 text-muted-foreground" />
            <span className="tabular-nums">
              {new Date(visit.scheduledAt).toLocaleTimeString(locale, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            {service && <span className="text-muted-foreground">· {service}</span>}
          </p>
          <p className="flex items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              {visit.site.name}
              <span className="block text-muted-foreground">
                {visit.site.address}, {visit.site.city}
              </span>
              {/* §9 lists getting to the site as a step of the technician's
                  day. The Google Maps search URL hands off to whichever maps
                  app the phone has, so this works on iOS and Android without
                  detecting either. */}
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destination)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)]"
              >
                <Navigation className="size-3.5" />
                {t("directions")}
              </a>
            </span>
          </p>
        </div>

        {deviceCount > 0 && (
          <p className="text-sm text-muted-foreground">{t("devicesCount", { count: deviceCount })}</p>
        )}

        {visit.site.accessNotes && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm">
            <span className="font-medium">{t("access")}: </span>
            {visit.site.accessNotes}
          </p>
        )}

        {visit.contract?.scope && (
          <p className="text-sm text-muted-foreground">{visit.contract.scope}</p>
        )}

        {start.isError && (
          <p className="text-sm text-destructive">{t("startError")}</p>
        )}

        <div className="flex flex-wrap gap-2">
          {started && deviceCount > 0 ? (
            <Button className="flex-1" variant="outline" onClick={() => setChecking(true)}>
              <Radar className="size-4" />
              {t("checkDevices", { checked: devicesChecked, total: deviceCount })}
            </Button>
          ) : null}
          {!started ? (
            <Button
              className="flex-1"
              onClick={() => start.mutate()}
              disabled={start.isPending}
            >
              <Play className="size-4" />
              {start.isPending ? t("starting") : t("start")}
            </Button>
          ) : (
            <Button className="flex-1" onClick={() => setCompleting(true)}>
              <ClipboardCheck className="size-4" />
              {t("complete")}
            </Button>
          )}
        </div>
      </CardContent>

      {workOrderId && checking ? (
        <DeviceChecksDialog workOrderId={workOrderId} siteId={visit.site.id} onClose={() => setChecking(false)} />
      ) : null}
      {workOrderId && (
        <CompleteVisitDialog
          visit={visit}
          workOrderId={workOrderId}
          open={completing}
          onOpenChange={setCompleting}
        />
      )}
    </Card>
  );
}
