"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { createUser, getUsers, updateUser, type UserRow } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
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

const ROLES = [
  "SENIOR_MANAGEMENT",
  "OPERATIONS_MANAGER",
  "SALES",
  "SUPERVISOR",
  "TECHNICIAN",
  "WAREHOUSE",
  "FINANCE",
  "QUALITY_OFFICER",
] as const;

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
 * server is what enforces them.
 */
export function UserAccounts() {
  const t = useTranslations("staff.accounts");
  const tRoles = useTranslations("staff.roles");
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const mayManage = can(user?.role, "manageAccounts");

  const { data, isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: getUsers,
    enabled: mayManage,
  });

  const mutation = useMutation({
    mutationFn: (input: { id: string; role?: string; isActive?: boolean }) =>
      updateUser(input.id, { role: input.role, isActive: input.isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });

  if (!mayManage) return null;

  return (
    <Card className="gap-0">
      <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
        <div className="grid gap-1">
          <CardTitle className="text-base">{t("title")}</CardTitle>
          <span className="text-xs text-muted-foreground">{t("subtitle")}</span>
        </div>
        <NewUserDialog />
      </CardHeader>
      <CardContent className="grid gap-2.5 pt-4">
        {isLoading && (
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        )}

        {data?.map((account: UserRow) => {
          // Your own account is shown but not editable here: the server
          // refuses it, and offering the control only produces an error.
          const isSelf = account.id === user?.id;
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

              <span className="flex items-center gap-2">
                {isSelf ? (
                  <span className="text-sm text-muted-foreground">
                    {tRoles(account.role)}
                  </span>
                ) : (
                  <>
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
                        {ROLES.map((r) => (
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
    </Card>
  );
}

function NewUserDialog() {
  const t = useTranslations("staff.accounts.form");
  const tRoles = useTranslations("staff.roles");
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<string>("TECHNICIAN");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => createUser({ email, fullName, role, password }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      queryClient.invalidateQueries({ queryKey: ["staff"] });
      setOpen(false);
      setEmail("");
      setFullName("");
      setPassword("");
    },
    onError: (e: Error) => setError(e.message),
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
            {ROLES.map((r) => (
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
      <p className="-mt-2 text-xs text-muted-foreground">{t("passwordHint")}</p>
    </FormDialog>
  );
}
