"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";

/**
 * The one clear refusal a page shows a role that may not read it, in place
 * of its filters, tiles and hints (which would only frame an empty page).
 * Worded like DataTable's own 403 state.
 */
export function ForbiddenNotice() {
  const t = useTranslations("table");
  return (
    <Card>
      <CardContent>
        <p className="py-10 text-center text-sm text-muted-foreground">{t("forbidden")}</p>
      </CardContent>
    </Card>
  );
}
