"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { createUser, getBranches, getUsers, updateUser, type UserRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can, ROLE_LIST } from "@/lib/permissions";
import { UserOverridesEditor } from "@/components/permissions/user-overrides-editor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Creating and administering accounts.
 *
 * This exists because the seed refuses to run in production — correctly, since
 * it creates eight accounts on a password printed in the README — which left a
 * real deployment with no way to make its first or any subsequent account.
 *
 * The server holds the locks that matter: nobody removes their own
 * administrator access, and the last active senior manager cannot be removed.
 * The screen mirrors the first of those by not offering the controls, but the
 * server is what enforces them. So is the third: only senior management may
 * make someone a senior manager or touch a senior manager's account, however
 * widely `users.manage` has been granted.
 */
export function UserAccounts() {
  const t = useTranslations("staff.accounts");
  const tRoles = useTranslations("staff.roles");
  const tPermissions = useTranslations("permissions.overrides");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const mayRead = can(user, "users.read");
  const mayManage = can(user, "users.manage");
  const mayEditPermissions = can(user, "permissions.manage");
  const isSeniorManager = user?.role === "SENIOR_MANAGEMENT";
  // Only a senior manager may hand out the senior management role.
  const assignableRoles = ROLE_LIST.filter(
    (r) => isSeniorManager || r !== "SENIOR_MANAGEMENT",
  );
  const [permissionsFor, setPermissionsFor] = useState<UserRow | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: getUsers,
    enabled: mayRead,
  });
  const branches = useQuery({ queryKey: ["branches"], queryFn: getBranches });

  const mutation = useMutation({
    mutationFn: (input: { id: string; role?: string; isActive?: boolean; branchId?: string }) =>
      updateUser(input.id, {
        role: input.role,
        isActive: input.isActive,
        branchId: input.branchId,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });

  if (!mayRead) return null;

  return (
    <Card className="gap-0">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="grid gap-1">
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <span className="text-xs text-muted-foreground">{t("subtitle")}</span>
        </div>
        {mayManage && <NewUserDialog roles={assignableRoles} />}
      </CardHeader>
      <CardContent className="grid gap-2.5 pt-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        )}

        {data?.map((account: UserRow) => {
          // Your own account is shown but not editable here: the server
          // refuses it, and offering the control only produces an error.
          const isSelf = account.id === user?.id;
          const editable =
            mayManage &&
            !isSelf &&
            (isSeniorManager || account.role !== "SENIOR_MANAGEMENT");
          return (
            <div
              key={account.id}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <span className="grid min-w-0">
                <span className="truncate text-sm font-medium">
                  {account.fullName}
                  {isSelf && (
                    <span className="ms-2 text-xs text-muted-foreground">
                      {t("you")}
                    </span>
                  )}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {account.email}
                </span>
              </span>

              <span className="flex flex-wrap items-center justify-end gap-2">
                {mayEditPermissions && !isSelf && account.role !== "SENIOR_MANAGEMENT" && (
                  <Button size="sm" variant="outline" onClick={() => setPermissionsFor(account)}>
                    {t("permissions")}
                  </Button>
                )}
                {!editable ? (
                  <span className="text-sm text-muted-foreground">
                    {tRoles(account.role)}
                  </span>
                ) : (
                  <>
                    <Select
                      value={account.branch?.id}
                      onValueChange={(branchId) =>
                        mutation.mutate({ id: account.id, branchId })
                      }
                    >
                      <SelectTrigger className="w-44 min-w-0" size="sm">
                        <SelectValue placeholder={t("branchPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        {branches.data?.filter((branch) => branch.isActive).map((branch) => (
                          <SelectItem key={branch.id} value={branch.id}>
                            {locale === "ar" ? branch.nameAr : branch.nameEn}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={account.role}
                      onValueChange={(role) =>
                        mutation.mutate({ id: account.id, role })
                      }
                    >
                      <SelectTrigger className="w-48 min-w-0" size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {assignableRoles.map((r) => (
                          <SelectItem key={r} value={r}>
                            {tRoles(r)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={mutation.isPending}
                      onClick={() =>
                        mutation.mutate({
                          id: account.id,
                          isActive: !account.isActive,
                        })
                      }
                    >
                      {account.isActive ? t("deactivate") : t("activate")}
                    </Button>
                  </>
                )}
              </span>
            </div>
          );
        })}
      </CardContent>

      <Dialog open={permissionsFor !== null} onOpenChange={(o) => !o && setPermissionsFor(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {tPermissions("title", { name: permissionsFor?.fullName ?? "" })}
            </DialogTitle>
            <DialogDescription>{tPermissions("description")}</DialogDescription>
          </DialogHeader>
          {permissionsFor && <UserOverridesEditor userId={permissionsFor.id} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function NewUserDialog({ roles }: { roles: readonly string[] }) {
  const t = useTranslations("staff.accounts.form");
  const tForms = useTranslations("forms");
  const tRoles = useTranslations("staff.roles");
  const locale = useLocale();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<string>("TECHNICIAN");
  const [password, setPassword] = useState("");
  const [branchId, setBranchId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const branches = useQuery({
    queryKey: ["branches"],
    queryFn: getBranches,
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createUser({ email, fullName, role, password, branchId: branchId || undefined }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      queryClient.invalidateQueries({ queryKey: ["staff"] });
      setOpen(false);
      setEmail("");
      setFullName("");
      setPassword("");
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        if (password.length < 8) return setError(t("validation.password"));
        mutation.mutate();
      }}
    >
      <Field label={t("fullName")}>
        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required />
      </Field>
      <Field label={t("email")}>
        <Input
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </Field>
      <Field label={t("role")}>
        <Select value={role} onValueChange={setRole}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {roles.map((r) => (
              <SelectItem key={r} value={r}>
                {tRoles(r)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("password")}>
        <Input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </Field>
      <Field label={t("branch")}>
        <Select value={branchId} onValueChange={setBranchId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("branchPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {branches.data?.filter((branch) => branch.isActive).map((branch) => (
              <SelectItem key={branch.id} value={branch.id}>
                {locale === "ar" ? branch.nameAr : branch.nameEn}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <p className="-mt-2 text-xs text-muted-foreground">{t("passwordHint")}</p>
    </FormDialog>
  );
}
