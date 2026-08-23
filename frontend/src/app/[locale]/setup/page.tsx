import { getTranslations, setRequestLocale } from "next-intl/server";
import { SetupWizard } from "@/components/setup/setup-wizard";
import { SetupGuard } from "@/components/setup/setup-guard";

export default async function SetupPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("setup");
  const tApp = await getTranslations("app");

  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <SetupGuard />
      <div className="w-full max-w-lg">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {t("subtitle", { app: tApp("name") })}
          </p>
        </div>
        <SetupWizard />
      </div>
    </div>
  );
}
