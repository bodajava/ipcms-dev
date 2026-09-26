"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  getPermissionCatalogue,
  getUserPermissions,
  updateUserOverrides,
  type PermissionEffect,
  type PermissionOverride,
  type UserPermissions,
} from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { groupByModule, usePermissionLabels } from "./permission-labels";

type Choice = "INHERIT" | PermissionEffect;

interface RowState {
  effect: Choice;
  reason: string;
  /** yyyy-mm-dd, or "" for no end date. */
  until: string;
}

const EMPTY_ROW: RowState = { effect: "INHERIT", reason: "", until: "" };

/** A stored expiry as the date input's yyyy-mm-dd, in local time. */
function toDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function initialRows(data: UserPermissions): Record<string, RowState> {
  const rows: Record<string, RowState> = {};
  // Expired exceptions are dropped: saving replaces the whole set, and there
  // is no point carrying forward something that no longer applies.
  for (const o of data.overrides.filter((o) => !o.expired)) {
    rows[o.permission] = {
      effect: o.effect,
      reason: o.reason ?? "",
      until: toDateInput(o.expiresAt),
    };
  }
  return rows;
}

/**
 * One person's exceptions on top of their role (استثناءات الصلاحيات):
 * inherit, allow or deny each permission, optionally with a reason and an
 * end date — "covering purchase approvals until the 30th".
 */
export function UserOverridesEditor({ userId, onSaved }: { userId: string; onSaved?: () => void }) {
  const query = useQuery({
    queryKey: ["permissions", "user", userId],
    queryFn: () => getUserPermissions(userId),
  });
  const t = useTranslations("permissions");
  if (query.isLoading) return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (query.error || !query.data) return <p className="text-sm text-destructive">{t("error")}</p>;
  // Keyed on the person only, so switching person starts clean. Keying on
  // the fetch time as well remounted the form after every save (and every
  // background refetch), which threw away the "saved" message, the filter and
  // any edit in progress. A save resets the rows itself, from the response.
  return <OverridesForm key={userId} data={query.data} onSaved={onSaved} />;
}

function OverridesForm({ data, onSaved }: { data: UserPermissions; onSaved?: () => void }) {
  const t = useTranslations("permissions.overrides");
  const tRoles = useTranslations("staff.roles");
  const labels = usePermissionLabels();
  const queryClient = useQueryClient();

  const catalogue = useQuery({ queryKey: ["permissions", "catalogue"], queryFn: getPermissionCatalogue });
  const [rows, setRows] = useState<Record<string, RowState>>(() => initialRows(data));
  const [filter, setFilter] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [status, setStatus] = useState<"saved" | "error" | null>(null);

  const roleGrants = useMemo(() => new Set(data.rolePermissions), [data.rolePermissions]);
  const active = Object.entries(rows).filter(([, r]) => r.effect !== "INHERIT");

  const effectiveCount = useMemo(() => {
    const set = new Set(roleGrants);
    for (const [key, r] of Object.entries(rows)) {
      if (r.effect === "ALLOW") set.add(key);
      if (r.effect === "DENY") set.delete(key);
    }
    return set.size;
  }, [roleGrants, rows]);

  const setRow = (key: string, patch: Partial<RowState>) => {
    setStatus(null);
    setRows((prev) => ({
      ...prev,
      [key]: { ...(prev[key] ?? EMPTY_ROW), ...patch },
    }));
  };

  const save = useMutation({
    mutationFn: () => {
      const overrides: PermissionOverride[] = active.map(([permission, r]) => ({
        permission,
        effect: r.effect as PermissionEffect,
        reason: r.reason.trim() || undefined,
        // The end of the chosen day, local time: "until the 30th" includes it.
        expiresAt: r.until ? new Date(`${r.until}T23:59:59`).toISOString() : undefined,
      }));
      return updateUserOverrides(data.userId, overrides);
    },
    onSuccess: (saved) => {
      // The server's answer is the stored set (reasons trimmed, expired
      // exceptions gone), so the form starts again from exactly that.
      queryClient.setQueryData(["permissions", "user", data.userId], saved);
      setRows(initialRows(saved));
      setStatus("saved");
      onSaved?.();
    },
    onError: () => setStatus("error"),
  });

  if (data.locked) return <p className="text-sm text-muted-foreground">{t("locked")}</p>;

  const needle = filter.trim().toLowerCase();
  const groups = groupByModule(catalogue.data ?? [])
    .map((g) => ({
      ...g,
      entries: g.entries.filter((e) => {
        if (e.adminOnly) return false;
        if (onlyExceptions && (rows[e.key]?.effect ?? "INHERIT") === "INHERIT") return false;
        if (!needle) return true;
        return (
          labels.action(e).toLowerCase().includes(needle) ||
          labels.module(e.module).toLowerCase().includes(needle)
        );
      }),
    }))
    .filter((g) => g.entries.length > 0);

  const choices: Choice[] = ["INHERIT", "ALLOW", "DENY"];
  const choiceLabel = (c: Choice) =>
    c === "INHERIT" ? t("inherit") : c === "ALLOW" ? t("allow") : t("deny");

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">{tRoles(data.role)}</Badge>
        <span className="text-muted-foreground">{t("effective", { count: effectiveCount })}</span>
        <span className="text-muted-foreground">·</span>
        <span className="text-muted-foreground">{t("active", { count: active.length })}</span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("search")}
          aria-label={t("search")}
          className="w-full min-w-0 sm:w-64"
        />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox checked={onlyExceptions} onCheckedChange={(v) => setOnlyExceptions(v === true)} />
          {t("onlyExceptions")}
        </label>
      </div>

      {groups.length === 0 && <p className="text-sm text-muted-foreground">{t("none")}</p>}

      <div className="grid gap-3">
        {groups.map((group) => (
          <section key={group.module} className="rounded-xl border">
            <h3 className="border-b bg-muted/50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {labels.module(group.module)}
            </h3>
            <ul className="divide-y">
              {group.entries.map((entry) => {
                const row = rows[entry.key] ?? EMPTY_ROW;
                return (
                  <li key={entry.key} className="grid gap-2 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 text-sm">
                        {labels.action(entry)}
                        <span className="ms-2 text-xs text-muted-foreground">
                          {roleGrants.has(entry.key) ? t("fromRole") : t("notFromRole")}
                        </span>
                      </span>
                      <div role="radiogroup" aria-label={labels.action(entry)} className="inline-flex rounded-lg border p-0.5">
                        {choices.map((c) => (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={row.effect === c}
                            onClick={() => setRow(entry.key, { effect: c })}
                            className={
                              "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors " +
                              (row.effect === c
                                ? c === "DENY"
                                  ? "bg-destructive/15 text-destructive"
                                  : c === "ALLOW"
                                    ? "bg-primary/15 text-[var(--accent-text)]"
                                    : "bg-foreground/10 text-foreground"
                                : "text-muted-foreground hover:bg-foreground/5")
                            }
                          >
                            {choiceLabel(c)}
                          </button>
                        ))}
                      </div>
                    </div>
                    {row.effect !== "INHERIT" && (
                      <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
                        <Input
                          value={row.reason}
                          maxLength={191}
                          onChange={(e) => setRow(entry.key, { reason: e.target.value })}
                          placeholder={t("reasonPlaceholder")}
                          aria-label={t("reason")}
                        />
                        <Input
                          type="date"
                          value={row.until}
                          onChange={(e) => setRow(entry.key, { until: e.target.value })}
                          aria-label={t("expiresAt")}
                          title={row.until ? t("expiresAt") : t("noExpiry")}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {status === "saved" && <p role="status" className="text-sm text-muted-foreground">{t("saved")}</p>}
      {status === "error" && <p role="alert" className="text-sm text-destructive">{t("error")}</p>}

      <div className="sticky bottom-0 flex justify-end border-t bg-background/95 py-3">
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </div>
  );
}
