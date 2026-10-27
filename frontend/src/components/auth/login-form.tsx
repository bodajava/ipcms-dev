"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Bug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useAuth } from "@/components/auth-provider";
import { ForgotPasswordDialog } from "@/components/auth/forgot-password-dialog";
import { PasswordInput } from "@/components/auth/password-input";
import { InstallApp } from "@/components/pwa/install-app";
import type { AuthUser } from "@/lib/api";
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

export function LoginForm({ onSuccess }: { onSuccess: (user: AuthUser) => void }) {
  const t = useTranslations("auth.login");
  const tApp = useTranslations("app");
  const { login } = useAuth();

  const schema = z.object({
    email: z.email(t("validation.emailRequired")),
    password: z.string().min(1, t("validation.passwordRequired")),
  });
  type FormValues = z.infer<typeof schema>;

  const [forgot, setForgot] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const mutation = useMutation({
    mutationFn: ({ email, password }: FormValues) => login(email, password),
    // The user's permissions decide the landing page, so it has to come back
    // out of here.
    onSuccess: (session) => onSuccess(session.user),
  });

  const errorMessage = () => {
    const status = (mutation.error as { status?: number } | null)?.status;
    if (status === 401) return t("invalid");
    if (status === 429) return t("rateLimited");
    return t("genericError");
  };

  return (
    // The sign-in card is the front door and gets more room than the cards
    // inside the app, which are dense by design.
    <Card className="w-full max-w-sm [--card-spacing:--spacing(6)]">
      {/* Card lays its children out as a flex column, but the form sits
          between them — so the form has to carry that layout or the header
          and content end up flush against each other. */}
      <form
        className="flex flex-col gap-(--card-spacing)"
        onSubmit={handleSubmit((values) => mutation.mutate(values))}
      >
        <CardHeader className="gap-0">
          {/* Mark and product name read as one lockup rather than an icon
              floating above a heading. */}
          <span className="mb-5 inline-flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Bug className="size-5" />
            </span>
            <span className="text-sm font-medium tracking-tight">
              {tApp("name")}
            </span>
          </span>
          <CardTitle className="text-xl tracking-tight">{t("title")}</CardTitle>
          <CardDescription className="mt-1.5">{t("subtitle")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="email">{t("email")}</Label>
            <Input
              id="email"
              type="email"
              inputMode="email"
              enterKeyHint="next"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              dir="ltr"
              className="text-start"
              placeholder={t("emailPlaceholder")}
              aria-invalid={!!errors.email}
              {...register("email")}
            />
            {errors.email && (
              <p className="text-xs text-destructive">{errors.email.message}</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="password">{t("password")}</Label>
              <button
                type="button"
                onClick={() => setForgot(true)}
                className="-my-2 rounded-md px-1 py-2 text-xs text-accent-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {t("forgot")}
              </button>
            </div>
            <PasswordInput
              id="password"
              enterKeyHint="go"
              autoComplete="current-password"
              placeholder={t("passwordPlaceholder")}
              aria-invalid={!!errors.password}
              {...register("password")}
            />
            {errors.password && (
              <p className="text-xs text-destructive">{errors.password.message}</p>
            )}
          </div>
          {mutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage()}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? t("submitting") : t("submit")}
          </Button>
          <InstallApp />
        </CardContent>
      </form>
      {forgot && <ForgotPasswordDialog initialEmail={getValues("email")} onClose={() => setForgot(false)} />}
    </Card>
  );
}
