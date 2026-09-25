"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  getCustomer,
  getCustomerPortalUsers,
  inviteCustomerPortalUser,
  setCustomerPortalUserActive,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { formatValue } from "@/components/reports/center/format";

const NEW = "NEW";

/**
 * Who at this customer can sign in to the customer portal, and the controls
 * to give a contact a login or suspend one. A portal login sees only this
 * customer's records.
 */
export function PortalAccessCard({ customerId }: { customerId: string }) {
  const t = useTranslations("customer360.portal");
  const tForms = useTranslations("forms");
  const locale = useLocale();
  const { user } = useAuth();
  const mayManage = can(user, "customers.managePortal");
  const queryClient = useQueryClient();
  const key = ["customer", customerId, "portal-users"];
  const { data, isLoading, error } = useQuery({ queryKey: key, queryFn: () => getCustomerPortalUsers(customerId) });

  const [open, setOpen] = useState(false);
  const [contactId, setContactId] = useState(NEW);
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ["customer", customerId], queryFn: () => getCustomer(customerId), enabled: open });
  const withLogin = new Set((data ?? []).map((u) => u.customerContactId).filter(Boolean));
  const contacts = (detail.data?.contacts ?? []).filter((c) => !withLogin.has(c.id));

  const invite = useMutation({
    mutationFn: () =>
      inviteCustomerPortalUser(customerId, {
        contactId: contactId === NEW ? undefined : contactId,
        email: email.trim() || undefined,
        fullName: fullName.trim() || undefined,
        password,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      setOpen(false);
      setContactId(NEW);
      setEmail("");
      setFullName("");
      setPassword("");
    },
    onError: () => setFormError(tForms("error")),
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      setCustomerPortalUserActive(customerId, id, isActive),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("title")}</CardTitle>
        {mayManage ? (
          <CardAction>
            <FormDialog
              open={open}
              onOpenChange={(o) => {
                setOpen(o);
                if (!o) setFormError(null);
              }}
              triggerLabel={t("invite")}
              title={t("inviteTitle")}
              description={t("inviteDescription")}
              isPending={invite.isPending}
              errorMessage={formError}
              onSubmit={() => {
                setFormError(null);
                const chosen = contacts.find((c) => c.id === contactId);
                if (!(email.trim() || chosen?.email)) return setFormError(t("validation.email"));
                if (contactId === NEW && fullName.trim().length < 2) return setFormError(t("validation.name"));
                if (password.length < 8) return setFormError(t("validation.password"));
                invite.mutate();
              }}
            >
              <Field label={t("contact")}>
                <Select value={contactId} onValueChange={setContactId}>
                  <SelectTrigger className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NEW}>{t("otherPerson")}</SelectItem>
                    {contacts.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {c.email ? ` · ${c.email}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {contactId === NEW ? (
                <Field label={t("fullName")}>
                  <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
                </Field>
              ) : null}
              <Field label={t("email")}>
                <Input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={contacts.find((c) => c.id === contactId)?.email ?? ""} />
              </Field>
              <Field label={t("password")}>
                <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            </FormDialog>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-16 animate-pulse rounded bg-muted" />
        ) : error ? (
          <p className="text-sm text-destructive">{t("error")}</p>
        ) : !data?.length ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="grid gap-3 text-sm">
            {data.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{u.fullName}</p>
                  <p className="text-xs text-muted-foreground">
                    <bdi dir="ltr">{u.email}</bdi> ·{" "}
                    {u.lastLoginAt ? t("lastLogin", { date: formatValue(u.lastLoginAt, "date", locale) }) : t("neverSignedIn")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={u.isActive ? "default" : "outline"}>{u.isActive ? t("active") : t("suspended")}</Badge>
                  {mayManage ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate({ id: u.id, isActive: !u.isActive })}
                    >
                      {u.isActive ? t("suspend") : t("restore")}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
