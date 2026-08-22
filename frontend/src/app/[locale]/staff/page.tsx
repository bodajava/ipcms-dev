"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getStaff, type StaffCredential } from "@/lib/api";
import { DashboardShell } from "@/components/dashboard/shell";
import { AttendanceRegister } from "@/components/dashboard/attendance-register";
import { UserAccounts } from "@/components/dashboard/user-accounts";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { NewCredentialDialog } from "@/components/forms/credential-dialogs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function StaffPage() {
  const t = useTranslations("staff");
  const locale = useLocale();

  const { data, isLoading, error } = useQuery({
    queryKey: ["staff"],
    queryFn: getStaff,
  });

  const date = (v: string | null) =>
    v
      ? new Date(v).toLocaleDateString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
      : "—";

  // A lapsed credential is a person who cannot be dispatched, so it is
  // surfaced above the roster rather than buried in one card.
  const lapsed =
    data?.flatMap((s) =>
      s.credentials
        .filter((c) => c.expired || c.expiringSoon)
        .map((c) => ({ person: s.fullName, credential: c })),
    ) ?? [];

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      <div className="flex justify-end">
        <NewCredentialDialog />
      </div>

      {lapsed.length > 0 && (
        <Card className="border-destructive/40">
          <CardHeader className="flex-row items-center gap-2 space-y-0">
            <AlertTriangle className="size-4 text-destructive" />
            <CardTitle className="text-sm">{t("attention")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2">
            {lapsed.map(({ person, credential }) => (
              <div
                key={credential.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>
                  <span className="font-medium">{person}</span>
                  <span className="text-muted-foreground"> — {credential.name}</span>
                </span>
                <span
                  className={
                    credential.expired
                      ? "font-medium text-destructive"
                      : "text-[var(--status-warning)]"
                  }
                >
                  {credential.expired ? t("expired") : t("expiringSoon")} ·{" "}
                  {date(credential.expiresOn)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <AttendanceRegister />

      <UserAccounts />

      {isLoading && <p className="text-sm text-muted-foreground">{t("loading")}</p>}
      {error && (
        <p className="text-sm text-destructive">{t("error")}</p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {data?.map((person) => (
          <Card key={person.id}>
            <CardHeader className="gap-1">
              <CardTitle className="text-base">{person.fullName}</CardTitle>
              <span className="text-xs text-muted-foreground">
                {t(`roles.${person.role}`)}
              </span>
              {person.branch ? (
                <span className="text-xs text-muted-foreground">
                  {locale === "ar" ? person.branch.nameAr : person.branch.nameEn}
                </span>
              ) : null}
            </CardHeader>
            <CardContent>
              {person.credentials.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("noCredentials")}</p>
              ) : (
                <ul className="grid gap-2.5">
                  {person.credentials.map((c: StaffCredential) => (
                    <li key={c.id} className="grid gap-0.5 text-sm">
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{c.name}</span>
                        <StatusBadge value={c.kind} namespace="credentialKind" />
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {c.issuer ? `${c.issuer} · ` : ""}
                        {c.expiresOn
                          ? `${t("until")} ${date(c.expiresOn)}`
                          : t("noExpiry")}
                      </span>
                      {(c.expired || c.expiringSoon) && (
                        <span
                          className={
                            c.expired
                              ? "text-xs font-medium text-destructive"
                              : "text-xs text-[var(--status-warning)]"
                          }
                        >
                          {c.expired ? t("expired") : t("expiringSoon")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </DashboardShell>
  );
}
