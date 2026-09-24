"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addCredential, getStaff } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const KINDS = [
  "TRAINING",
  "CERTIFICATE",
  "LICENCE",
  "MEDICAL",
  "DOCUMENT",
] as const;

/** Records a qualification, licence or document against a person (§13). */
export function NewCredentialDialog() {
  const t = useTranslations("staff.form");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [kind, setKind] = useState<string>("TRAINING");
  const [name, setName] = useState("");
  const [issuer, setIssuer] = useState("");
  const [issuedOn, setIssuedOn] = useState(today);
  const [expiresOn, setExpiresOn] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: staff } = useQuery({
    queryKey: ["staff"],
    queryFn: getStaff,
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () =>
      addCredential({
        userId,
        kind,
        name,
        issuedOn: new Date(issuedOn).toISOString(),
        issuer: issuer || undefined,
        // Left blank means it does not expire, which is not the same as
        // expired — the server stores null and the view keeps them apart.
        expiresOn: expiresOn ? new Date(expiresOn).toISOString() : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff"] });
      setOpen(false);
      setUserId("");
      setName("");
      setIssuer("");
      setIssuedOn(today);
      setExpiresOn("");
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user, "staff.manageCredentials")) return null;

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
        if (!userId) return setError(t("validation.person"));
        if (name.trim().length < 2) return setError(t("validation.name"));
        mutation.mutate();
      }}
    >
      <Field label={t("person")}>
        <Select value={userId} onValueChange={setUserId}>
          <SelectTrigger className="w-full min-w-0">
            <SelectValue placeholder={t("personPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {staff?.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {t(`kinds.${k}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("issuer")}>
          <Input value={issuer} onChange={(e) => setIssuer(e.target.value)} />
        </Field>
      </div>

      <Field label={t("name")}>
        <Input
          value={name}
          placeholder={t("namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("issuedOn")}>
          <Input
            type="date"
            value={issuedOn}
            max={today}
            onChange={(e) => setIssuedOn(e.target.value)}
            required
          />
        </Field>
        <Field label={t("expiresOn")}>
          <Input
            type="date"
            value={expiresOn}
            min={issuedOn}
            placeholder={t("expiresOnHint")}
            onChange={(e) => setExpiresOn(e.target.value)}
          />
        </Field>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">{t("expiresOnHint")}</p>
    </FormDialog>
  );
}
