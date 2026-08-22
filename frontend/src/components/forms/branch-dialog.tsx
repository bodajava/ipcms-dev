"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  createBranch,
  updateBranch,
  type BranchRow,
} from "@/lib/api";
import { Field, FormDialog } from "@/components/forms/form-dialog";
import { Input } from "@/components/ui/input";

export function BranchDialog({ branch }: { branch?: BranchRow }) {
  const t = useTranslations("branches.form");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(branch?.code ?? "");
  const [nameAr, setNameAr] = useState(branch?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(branch?.nameEn ?? "");
  const [city, setCity] = useState(branch?.city ?? "");
  const [address, setAddress] = useState(branch?.address ?? "");
  const [phone, setPhone] = useState(branch?.phone ?? "");
  const [email, setEmail] = useState(branch?.email ?? "");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        code,
        nameAr,
        nameEn,
        city: city || undefined,
        address: address || undefined,
        phone: phone || undefined,
        email: email || undefined,
      };
      return branch ? updateBranch(branch.id, input) : createBranch(input);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["branches"] });
      setOpen(false);
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (!value) setError(null);
      }}
      triggerLabel={branch ? t("editTrigger") : t("trigger")}
      title={branch ? t("editTitle") : t("title")}
      description={t("description")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => mutation.mutate()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("code")}>
          <Input value={code} onChange={(event) => setCode(event.target.value)} required />
        </Field>
        <Field label={t("city")}>
          <Input value={city} onChange={(event) => setCity(event.target.value)} />
        </Field>
        <Field label={t("nameAr")}>
          <Input dir="rtl" value={nameAr} onChange={(event) => setNameAr(event.target.value)} required />
        </Field>
        <Field label={t("nameEn")}>
          <Input dir="ltr" value={nameEn} onChange={(event) => setNameEn(event.target.value)} required />
        </Field>
        <Field label={t("phone")}>
          <Input dir="ltr" value={phone} onChange={(event) => setPhone(event.target.value)} />
        </Field>
        <Field label={t("email")}>
          <Input dir="ltr" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </Field>
      </div>
      <Field label={t("address")}>
        <Input value={address} onChange={(event) => setAddress(event.target.value)} />
      </Field>
    </FormDialog>
  );
}
