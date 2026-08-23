"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CheckCircle2 } from "lucide-react";
import {
  completeSetup,
  type SetupAdminInput,
  type SetupCompanyInput,
} from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/i18n/navigation";

const emptyCompany: SetupCompanyInput = {
  nameAr: "",
  nameEn: "",
  taxNumber: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  currency: "EGP",
};

const emptyAdmin: SetupAdminInput = { fullName: "", email: "", password: "" };

/**
 * First-run wizard: company profile, then the first admin account.
 *
 * Deliberately not a form library here — two short steps and no dynamic
 * fields don't earn react-hook-form's setup cost, unlike the domain forms
 * elsewhere that validate a dozen fields against a live schema.
 */
export function SetupWizard() {
  const t = useTranslations("setup");
  const router = useRouter();
  const [step, setStep] = useState<"company" | "admin" | "done">("company");
  const [company, setCompany] = useState(emptyCompany);
  const [admin, setAdmin] = useState(emptyAdmin);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => completeSetup(company, admin),
    onSuccess: () => setStep("done"),
  });

  const errorMessage = () => {
    const status = (mutation.error as { status?: number } | null)?.status;
    if (status === 409) return t("error.alreadyConfigured");
    return t("error.generic");
  };

  if (step === "done") {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <CheckCircle2 className="size-10 text-primary" />
          <h2 className="text-lg font-semibold">{t("success.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("success.description")}</p>
          <Button className="mt-2" onClick={() => router.replace("/login")}>
            {t("success.goToLogin")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (step === "company") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("steps.company")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!company.nameAr.trim() || !company.nameEn.trim()) {
                setCompanyError(t("validation.required"));
                return;
              }
              setCompanyError(null);
              setStep("admin");
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("company.nameAr")}>
                <Input
                  value={company.nameAr}
                  onChange={(e) => setCompany({ ...company, nameAr: e.target.value })}
                  dir="rtl"
                  required
                />
              </Field>
              <Field label={t("company.nameEn")}>
                <Input
                  value={company.nameEn}
                  onChange={(e) => setCompany({ ...company, nameEn: e.target.value })}
                  required
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("company.taxNumber")}>
                <Input
                  value={company.taxNumber}
                  onChange={(e) => setCompany({ ...company, taxNumber: e.target.value })}
                />
              </Field>
              <Field label={t("company.phone")}>
                <Input
                  value={company.phone}
                  onChange={(e) => setCompany({ ...company, phone: e.target.value })}
                />
              </Field>
            </div>
            <Field label={t("company.email")}>
              <Input
                type="email"
                value={company.email}
                onChange={(e) => setCompany({ ...company, email: e.target.value })}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("company.address")}>
                <Input
                  value={company.address}
                  onChange={(e) => setCompany({ ...company, address: e.target.value })}
                />
              </Field>
              <Field label={t("company.city")}>
                <Input
                  value={company.city}
                  onChange={(e) => setCompany({ ...company, city: e.target.value })}
                />
              </Field>
            </div>
            <Field label={t("company.currency")}>
              <Input
                value={company.currency}
                onChange={(e) => setCompany({ ...company, currency: e.target.value })}
              />
            </Field>
            {companyError && <p className="text-sm text-destructive">{companyError}</p>}
            <Button type="submit" className="w-full">
              {t("company.next")}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("steps.admin")}</CardTitle>
        <CardDescription>{t("admin.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!admin.fullName.trim() || !admin.email.trim()) {
              setAdminError(t("validation.required"));
              return;
            }
            if (admin.password.length < 8) {
              setAdminError(t("validation.passwordTooShort"));
              return;
            }
            setAdminError(null);
            mutation.mutate();
          }}
        >
          <Field label={t("admin.fullName")}>
            <Input
              value={admin.fullName}
              onChange={(e) => setAdmin({ ...admin, fullName: e.target.value })}
              required
            />
          </Field>
          <Field label={t("admin.email")}>
            <Input
              type="email"
              value={admin.email}
              onChange={(e) => setAdmin({ ...admin, email: e.target.value })}
              autoComplete="username"
              required
            />
          </Field>
          <Field label={t("admin.password")} hint={t("admin.passwordHint")}>
            <Input
              type="password"
              value={admin.password}
              onChange={(e) => setAdmin({ ...admin, password: e.target.value })}
              autoComplete="new-password"
              minLength={8}
              required
            />
          </Field>
          {(adminError || mutation.isError) && (
            <p className="text-sm text-destructive">{adminError ?? errorMessage()}</p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => setStep("company")}
            >
              {t("admin.back")}
            </Button>
            <Button type="submit" className="flex-1" disabled={mutation.isPending}>
              {mutation.isPending ? t("admin.submitting") : t("admin.submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
