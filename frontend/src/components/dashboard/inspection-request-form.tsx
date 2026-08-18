"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { postInspectionRequestEcho } from "@/lib/api";

export function InspectionRequestForm() {
  const t = useTranslations("inspectionForm");

  const schema = z.object({
    fullName: z.string().min(1, t("validation.fullNameRequired")),
    phone: z.string().min(1, t("validation.phoneRequired")),
    city: z.string().min(1, t("validation.cityRequired")),
    notes: z.string().optional(),
  });
  type FormValues = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema) });

  const mutation = useMutation({
    mutationFn: postInspectionRequestEcho,
    onSuccess: () => reset(),
  });

  const onSubmit = (values: FormValues) => mutation.mutate(values);

  return (
    <Card>
      <form onSubmit={handleSubmit(onSubmit)}>
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>{t("description")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="fullName">{t("fields.fullName")}</Label>
            <Input
              id="fullName"
              placeholder={t("placeholders.fullName")}
              {...register("fullName")}
            />
            {errors.fullName && (
              <p className="text-xs text-destructive">{errors.fullName.message}</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="phone">{t("fields.phone")}</Label>
            <Input
              id="phone"
              type="tel"
              placeholder={t("placeholders.phone")}
              {...register("phone")}
            />
            {errors.phone && (
              <p className="text-xs text-destructive">{errors.phone.message}</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="city">{t("fields.city")}</Label>
            <Input
              id="city"
              placeholder={t("placeholders.city")}
              {...register("city")}
            />
            {errors.city && (
              <p className="text-xs text-destructive">{errors.city.message}</p>
            )}
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="notes">{t("fields.notes")}</Label>
            <Textarea
              id="notes"
              placeholder={t("placeholders.notes")}
              {...register("notes")}
            />
          </div>
        </CardContent>
        <CardFooter className="flex flex-col items-start gap-2">
          <Button type="submit" disabled={isSubmitting || mutation.isPending}>
            {mutation.isPending ? t("submitting") : t("submit")}
          </Button>
          {mutation.isSuccess && (
            <p className="text-sm text-[var(--status-success)]">
              {t("success", {
                time: new Date(mutation.data.receivedAt).toLocaleTimeString(),
              })}
            </p>
          )}
          {mutation.isError && (
            <p className="text-sm text-destructive">{t("error")}</p>
          )}
        </CardFooter>
      </form>
    </Card>
  );
}
