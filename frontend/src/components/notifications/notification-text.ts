"use client";

import { useLocale, useTranslations } from "next-intl";
import type { NotificationParams, NotificationRow } from "@/lib/api";

/**
 * A notification's sentence, written in the reader's language from the
 * kind and parameters stored with it (the server stores no text).
 */
export function useNotificationText() {
  const t = useTranslations("notifications.stock");
  const tNotifications = useTranslations("notifications");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  return (n: Pick<NotificationRow, "kind" | "params">) => {
    const p: NotificationParams = n.params ?? {};
    if (n.kind === "PORTAL_COMPLAINT") {
      return tNotifications("portalComplaint", {
        reference: p.reference ?? "",
        customer: p.customer ?? "",
        subject: p.subject ?? "",
      });
    }
    if (n.kind !== "STOCK_ALERT" || !p.alertKind) return "";
    const num = (v?: string) => (v && v !== "" && Number.isFinite(Number(v)) ? qty.format(Number(v)) : "—");
    let unit = p.unit ?? "";
    try {
      unit = p.unit ? tUnit(p.unit) : "";
    } catch {
      /* an unknown unit prints as stored */
    }
    return t(p.alertKind, {
      product: (locale === "ar" ? p.productNameAr : p.productNameEn) ?? "",
      warehouse: p.warehouse || "—",
      batch: p.batch || "—",
      quantity: num(p.quantity),
      threshold: num(p.threshold),
      unit,
      date: p.expiryDate
        ? new Date(p.expiryDate).toLocaleDateString(locale, { dateStyle: "medium" })
        : "—",
    });
  };
}

/** "3 minutes ago", in the reader's language. */
export function useRelativeTime() {
  const locale = useLocale();
  const t = useTranslations("notifications");
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  return (iso: string, now: number) => {
    const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
    const abs = Math.abs(seconds);
    if (abs < 45) return t("justNow");
    if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
    if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), "hour");
    return rtf.format(Math.round(seconds / 86_400), "day");
  };
}
