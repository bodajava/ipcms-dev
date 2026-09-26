"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useMemo, useState } from "react";
import {
  getPermissionCatalogue,
  getRolePermissions,
  resetRolePermissions,
  updateRolePermissions,
  type PermissionCatalogueEntry,
  type RolePermissionsRow,
} from "@/lib/api";
import { ROLE_LIST } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { groupByModule, usePermissionLabels } from "./permission-labels";
import { OfficialPdfButton } from "@/components/reports/official-pdf-button";

type Draft = Record<string, string[]>;

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((k) => b.includes(k));

/**
 * The role × permission matrix (مصفوفة الصلاحيات).
 *
 * Edits are held locally until saved, so an administrator can rework a role
 * in one pass and see what they are about to change. Senior management is
 * shown fully ticked and locked: it holds everything, always. Admin-only
 * rows are locked for every other role.
 *
 * Wide screens get the full grid; a phone gets one role at a time, picked
 * from a select, so nothing scrolls sideways.
 */
export function RolePermissionMatrix() {
  const t = useTranslations("permissions");
  const tRoles = useTranslations("staff.roles");
  const tForms = useTranslations("forms");
  const labels = usePermissionLabels();
  const queryClient = useQueryClient();

  const catalogue = useQuery({ queryKey: ["permissions", "catalogue"], queryFn: getPermissionCatalogue });
  const roles = useQuery({ queryKey: ["permissions", "roles"], queryFn: getRolePermissions });

  const [draft, setDraft] = useState<Draft>({});
  const [focusRole, setFocusRole] = useState<string>("OPERATIONS_MANAGER");
  const [resetting, setResetting] = useState<string | null>(null);
  const [status, setStatus] = useState<"saved" | "error" | null>(null);

  const serverByRole = useMemo(() => {
    const map: Record<string, RolePermissionsRow> = {};
    for (const row of roles.data ?? []) map[row.role] = row;
    return map;
  }, [roles.data]);

  const groups = useMemo(() => groupByModule(catalogue.data ?? []), [catalogue.data]);
  const editableRoles = ROLE_LIST.filter((r) => serverByRole[r] && !serverByRole[r].locked);
  const current = (role: string) => draft[role] ?? serverByRole[role]?.permissions ?? [];
  const changedRoles = Object.keys(draft).filter(
    (role) => !sameSet(draft[role], serverByRole[role]?.permissions ?? []),
  );
  const changeCount = changedRoles.reduce((sum, role) => {
    const before = serverByRole[role]?.permissions ?? [];
    const after = draft[role];
    return (
      sum +
      after.filter((k) => !before.includes(k)).length +
      before.filter((k) => !after.includes(k)).length
    );
  }, 0);

  const toggle = (role: string, keys: string[], on: boolean) => {
    setStatus(null);
    setDraft((prev) => {
      const base = prev[role] ?? serverByRole[role]?.permissions ?? [];
      const next = on
        ? [...new Set([...base, ...keys])]
        : base.filter((k) => !keys.includes(k));
      return { ...prev, [role]: next };
    });
  };

  const save = useMutation({
    mutationFn: () =>
      Promise.all(changedRoles.map((role) => updateRolePermissions(role, draft[role]))),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["permissions"] });
      setDraft({});
      setStatus("saved");
    },
    onError: () => setStatus("error"),
  });

  const reset = useMutation({
    mutationFn: (role: string) => resetRolePermissions(role),
    onSuccess: async (_row, role) => {
      await queryClient.invalidateQueries({ queryKey: ["permissions"] });
      setDraft((prev) => {
        const next = { ...prev };
        delete next[role];
        return next;
      });
      setResetting(null);
      setStatus("saved");
    },
    onError: () => setStatus("error"),
  });

  if (catalogue.isLoading || roles.isLoading) {
    return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  }
  if (catalogue.error || roles.error || !catalogue.data || !roles.data) {
    return <p className="text-sm text-destructive">{t("error")}</p>;
  }

  const isGranted = (role: string, key: string) =>
    serverByRole[role]?.locked || current(role).includes(key);
  const grantable = (entries: PermissionCatalogueEntry[]) =>
    entries.filter((e) => !e.adminOnly).map((e) => e.key);
  const moduleState = (role: string, entries: PermissionCatalogueEntry[]) => {
    const keys = grantable(entries);
    const held = keys.filter((k) => current(role).includes(k)).length;
    if (keys.length === 0) return false;
    if (held === keys.length) return true;
    return held === 0 ? false : ("indeterminate" as const);
  };
  const isModified = (role: string) =>
    !serverByRole[role]?.locked &&
    !sameSet(current(role), serverByRole[role]?.defaults ?? []);

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("propagation")}</p>

      {/* Toolbar: which role the phone view shows, and resetting a role. */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={focusRole} onValueChange={setFocusRole}>
          <SelectTrigger className="w-full min-w-0 sm:w-64" aria-label={t("role")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {editableRoles.map((role) => (
              <SelectItem key={role} value={role}>
                {tRoles(role)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          onClick={() => setResetting(focusRole)}
          disabled={reset.isPending}
        >
          <RotateCcw className="size-4" />
          {t("reset")}
        </Button>
        {isModified(focusRole) && (
          <span className="text-xs text-muted-foreground">{t("modified")}</span>
        )}
        <div className="ms-auto">
          {/* The saved matrix, as a PDF: one row per permission, a dot per
              role that holds it. Unsaved edits are not in it. */}
          <OfficialPdfButton
            filename="role-permissions"
            payload={{
              title: t("pdf.title"),
              orientation: "landscape",
              columns: [
                { key: "module", label: t("pdf.module"), width: 1.3 },
                { key: "permission", label: t("pdf.permission"), width: 2.2 },
                ...ROLE_LIST.map((role) => ({ key: role, label: tRoles(role), width: 0.8 })),
              ],
              rows: groups.flatMap((group) =>
                group.entries.map((entry) => ({
                  module: labels.module(group.module),
                  permission: labels.action(entry),
                  ...Object.fromEntries(
                    ROLE_LIST.map((role) => [
                      role,
                      serverByRole[role]?.locked || serverByRole[role]?.permissions.includes(entry.key) ? "•" : "",
                    ]),
                  ),
                })),
              ),
            }}
          />
        </div>
      </div>

      {/* Wide screens: the whole grid, in its own scroll box one screen
          tall. Nine role columns can be wider than the page, so the box has
          to scroll sideways, and an element that scrolls on one axis is a
          scroll container on both: a sticky header inside it sticks to the
          box, not to the window. Before, the box was as tall as all 138 rows,
          so the header simply scrolled off with the page. Bounding the box's
          height keeps the role names on screen whichever row is in view. */}
      <div
        data-testid="permission-matrix-scroll"
        className="hidden max-h-[calc(100dvh-10rem)] overflow-auto rounded-xl border lg:block"
      >
        <table className="w-full border-collapse text-sm">
          {/* The row border scrolls with the table under a sticky header, so
              the rule under the header is drawn on the cells instead. */}
          <thead className="sticky top-0 z-10 bg-card [&_th]:shadow-[inset_0_-1px_0_var(--border)]">
            <tr>
              <th className="min-w-56 px-3 py-2 text-start font-medium">{t("permission")}</th>
              {ROLE_LIST.map((role) => (
                <th key={role} className="px-1.5 py-2 text-center align-bottom text-xs font-medium">
                  <span className="inline-flex flex-col items-center gap-1">
                    {serverByRole[role]?.locked && <Lock className="size-3.5 text-muted-foreground" aria-label={t("locked")} />}
                    <span className="max-w-20 leading-tight">{tRoles(role)}</span>
                    {isModified(role) && (
                      <span className="size-1.5 rounded-full bg-primary" title={t("modified")} />
                    )}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <Fragment key={group.module}>
                <tr className="border-b bg-muted/50">
                  <th scope="rowgroup" className="px-3 py-1.5 text-start text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {labels.module(group.module)}
                  </th>
                  {ROLE_LIST.map((role) => {
                    const locked = serverByRole[role]?.locked;
                    const keys = grantable(group.entries);
                    return (
                      <td key={role} className="px-1.5 py-1.5 text-center">
                        <Checkbox
                          aria-label={t("selectModule", { module: labels.module(group.module), role: tRoles(role) })}
                          checked={locked ? true : moduleState(role, group.entries)}
                          disabled={locked || keys.length === 0}
                          onCheckedChange={(v) => toggle(role, keys, v === true)}
                        />
                      </td>
                    );
                  })}
                </tr>
                {group.entries.map((entry) => (
                  <tr key={entry.key} className="border-b last:border-0 hover:bg-foreground/[0.03]">
                    <th scope="row" className="px-3 py-1.5 text-start font-normal">
                      <span className="flex items-center gap-1.5">
                        {labels.action(entry)}
                        {entry.adminOnly && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="size-3" />
                            {t("adminOnly")}
                          </span>
                        )}
                      </span>
                    </th>
                    {ROLE_LIST.map((role) => {
                      const locked = serverByRole[role]?.locked || entry.adminOnly;
                      return (
                        <td key={role} className="px-1.5 py-1.5 text-center">
                          <Checkbox
                            aria-label={`${labels.action(entry)} — ${tRoles(role)}`}
                            checked={isGranted(role, entry.key)}
                            disabled={locked}
                            onCheckedChange={(v) => toggle(role, [entry.key], v === true)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Narrow screens: the selected role only. */}
      <div className="grid gap-3 lg:hidden">
        {groups.map((group) => {
          const keys = grantable(group.entries);
          return (
            <section key={group.module} className="rounded-xl border">
              <label className="flex min-h-11 items-center gap-3 border-b bg-muted/50 px-3 py-2 text-sm font-semibold">
                <Checkbox
                  checked={moduleState(focusRole, group.entries)}
                  disabled={keys.length === 0}
                  onCheckedChange={(v) => toggle(focusRole, keys, v === true)}
                />
                {labels.module(group.module)}
              </label>
              <ul>
                {group.entries.map((entry) => (
                  <li key={entry.key}>
                    <label className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm">
                      <Checkbox
                        checked={isGranted(focusRole, entry.key)}
                        disabled={entry.adminOnly}
                        onCheckedChange={(v) => toggle(focusRole, [entry.key], v === true)}
                      />
                      <span className="min-w-0 flex-1">{labels.action(entry)}</span>
                      {entry.adminOnly && <Lock className="size-3.5 text-muted-foreground" aria-label={t("adminOnly")} />}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      {status === "saved" && changeCount === 0 && (
        <p role="status" className="text-sm text-muted-foreground">{t("saved")}</p>
      )}
      {status === "error" && (
        <p role="alert" className="text-sm text-destructive">{t("saveError")}</p>
      )}

      {changeCount > 0 && (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3 shadow-lg">
          <span className="text-sm font-medium">{t("unsaved", { count: changeCount })}</span>
          <span className="flex gap-2">
            <Button variant="ghost" onClick={() => { setDraft({}); setStatus(null); }} disabled={save.isPending}>
              {t("discard")}
            </Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending ? t("saving") : t("save")}
            </Button>
          </span>
        </div>
      )}

      <Dialog open={resetting !== null} onOpenChange={(o) => !o && setResetting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("resetTitle", { role: resetting ? tRoles(resetting) : "" })}</DialogTitle>
            <DialogDescription>{t("resetConfirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setResetting(null)}>
              {tForms("cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={reset.isPending}
              onClick={() => resetting && reset.mutate(resetting)}
            >
              {t("resetAction")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
