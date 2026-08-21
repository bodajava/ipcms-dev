"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { getAttendance, recordAttendance } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { useToday } from "@/lib/use-today";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const STATUSES = ["PRESENT", "ABSENT", "LEAVE", "SICK", "REST_DAY"] as const;

// Distinct from any status: nobody has said yet. Radix Select cannot hold an
// empty string as a value, so the unrecorded state needs a name of its own.
const UNRECORDED = "__unrecorded__";

/**
 * §2 متابعة الحضور — who is in today.
 *
 * The dashboard's "technicians on duty" counts who has work booked, which is
 * a different question: someone can be on leave with visits still assigned to
 * them, and that is the case a supervisor needs to catch before the day
 * starts.
 *
 * Anyone with no record reads as unrecorded, never as absent. A missing row
 * is not an absence, and showing it as one would be the first wrong number of
 * the morning.
 */
export function AttendanceRegister() {
  const t = useTranslations("staff.attendance");
  const tRoles = useTranslations("staff.roles");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const today = useToday();

  const mayRecord = can(user?.role, "recordAttendance");

  const { data, isLoading } = useQuery({
    queryKey: ["attendance"],
    queryFn: () => getAttendance(),
  });

  const mutation = useMutation({
    mutationFn: (input: { userId: string; status: string }) =>
      recordAttendance({
        userId: input.userId,
        // Any moment on the day is fine — the server normalises it, so one
        // person has one row per day however often it is touched.
        date: new Date().toISOString(),
        status: input.status,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["attendance"] }),
  });

  const recorded = data?.people.filter((p) => p.status).length ?? 0;

  return (
    <Card className="gap-0">
      <CardHeader className="gap-1">
        <CardTitle className="text-base">{t("title")}</CardTitle>
        <span className="text-xs text-muted-foreground">
          {today
            ? today.toLocaleDateString(locale, {
                weekday: "long",
                day: "numeric",
                month: "long",
              })
            : ""}
          {data && ` · ${t("recordedOf", { recorded, total: data.people.length })}`}
        </span>
      </CardHeader>
      <CardContent className="grid gap-2.5 pt-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        )}

        {data?.people.map((person) => (
          <div
            key={person.userId}
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <span className="grid min-w-0">
              <span className="truncate text-sm font-medium">
                {person.fullName}
              </span>
              <span className="text-xs text-muted-foreground">
                {tRoles(person.role)}
              </span>
            </span>

            {mayRecord ? (
              <Select
                value={person.status ?? UNRECORDED}
                onValueChange={(status) =>
                  mutation.mutate({ userId: person.userId, status })
                }
              >
                <SelectTrigger className="w-40 min-w-0" size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* Present but never selectable: recording someone as
                      "unrecorded" is not a thing you do on purpose. */}
                  <SelectItem value={UNRECORDED} disabled>
                    {t("unrecorded")}
                  </SelectItem>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`statuses.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span
                className={`text-sm ${
                  person.status ? "" : "text-muted-foreground"
                }`}
              >
                {person.status ? t(`statuses.${person.status}`) : t("unrecorded")}
              </span>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
