"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Bug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useAuth } from "@/components/auth-provider";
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

export function LoginForm({ onSuccess }: { onSuccess: (role: string) => void }) {
  const t = useTranslations("auth.login");
  const tApp = useTranslations("app");
  const { login } = useAuth();

  const schema = z.object({
    email: z.email(t("validation.emailRequired")),
    password: z.string().min(1, t("validation.passwordRequired")),
  });
  type FormValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const mutation = useMutation({
    mutationFn: ({ email, password }: FormValues) => login(email, password),
    // The role decides the landing page, so it has to come back out of here.
    onSuccess: (session) => onSuccess(session.user.role),
  });

  const errorMessage = () => {
    const status = (mutation.error as { status?: number } | null)?.status;
    if (status === 401) return t("invalid");
    if (status === 429) return t("rateLimited");
    return t("genericError");
  };

  return (
    <Card className="w-full max-w-sm">
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))}>
        <CardHeader>
          <span className="mb-2 flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Bug className="size-5" />
          </span>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>
            {tApp("name")} — {t("subtitle")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="email">{t("email")}</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              placeholder={t("emailPlaceholder")}
              {...register("email")}
            />
            {errors.email && (
              <p className="text-xs text-destructive">{errors.email.message}</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="password">{t("password")}</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              placeholder={t("passwordPlaceholder")}
              {...register("password")}
            />
            {errors.password && (
              <p className="text-xs text-destructive">{errors.password.message}</p>
            )}
          </div>
          {mutation.isError && (
            <p className="text-sm text-destructive">{errorMessage()}</p>
          )}
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? t("submitting") : t("submit")}
          </Button>
        </CardContent>
      </form>
    </Card>
  );
}
