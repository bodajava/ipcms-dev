"use client";

import { useMutation } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ApiError, confirmPasswordReset, requestPasswordReset } from "@/lib/api";
import { Link } from "@/i18n/navigation";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MIN_PASSWORD = 8;

/**
 * Forgotten password: an emailed six-digit code, then a new password. Open
 * to anyone (staff and customer portal logins alike); the request step
 * answers the same whether or not the address has an account, and setting
 * the new password signs every other device out.
 */
export default function ResetPasswordPage() {
  const t = useTranslations("auth.reset");
  const locale = useLocale();
  const [step, setStep] = useState<"request" | "confirm" | "done">("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);

  const failure = (err: unknown) => {
    const status = err instanceof ApiError ? err.status : 0;
    if (status === 429) return setError(t("rateLimited"));
    if (status === 401) return setError(t("invalidCode"));
    setError(t("error"));
  };
  const request = useMutation({
    mutationFn: () => requestPasswordReset(email.trim(), locale),
    onSuccess: () => {
      setError(null);
      setStep("confirm");
    },
    onError: failure,
  });
  const reset = useMutation({
    mutationFn: () => confirmPasswordReset({ email: email.trim(), code: code.trim(), newPassword: password }),
    onSuccess: () => {
      setError(null);
      setStep("done");
    },
    onError: failure,
  });

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex justify-end gap-2 p-4">
        <LocaleSwitcher />
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <Card className="w-full max-w-sm [--card-spacing:--spacing(6)]">
          <CardHeader className="gap-0">
            <span className="mb-5 flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <KeyRound className="size-5" />
            </span>
            <CardTitle className="text-xl tracking-tight">{t("title")}</CardTitle>
            <CardDescription className="mt-1.5">
              {step === "request" ? t("requestHint") : step === "confirm" ? t("confirmHint", { email: email.trim() }) : t("doneHint")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {step === "request" ? (
              <form
                className="grid gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(t("validation.email"));
                  request.mutate();
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-email">{t("email")}</Label>
                  <Input
                    id="reset-email"
                    type="email"
                    dir="ltr"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <Button type="submit" className="w-full" disabled={request.isPending}>
                  {request.isPending ? t("sending") : t("send")}
                </Button>
              </form>
            ) : step === "confirm" ? (
              <form
                className="grid gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!/^\d{6}$/.test(code.trim())) return setError(t("validation.code"));
                  if (password.length < MIN_PASSWORD) return setError(t("validation.password", { min: MIN_PASSWORD }));
                  if (password !== confirm) return setError(t("validation.mismatch"));
                  reset.mutate();
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-code">{t("code")}</Label>
                  <Input
                    id="reset-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    dir="ltr"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-new">{t("newPassword")}</Label>
                  <Input
                    id="reset-new"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-confirm">{t("confirmPassword")}</Label>
                  <Input
                    id="reset-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </div>
                {error ? <p className="text-sm text-destructive">{error}</p> : null}
                <Button type="submit" className="w-full" disabled={reset.isPending}>
                  {reset.isPending ? t("saving") : t("save")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={request.isPending}
                  onClick={() => {
                    setError(null);
                    request.mutate();
                  }}
                >
                  {t("resend")}
                </Button>
              </form>
            ) : null}
            <Link href="/login" className="text-center text-sm text-muted-foreground hover:text-foreground hover:underline">
              {t("backToLogin")}
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
