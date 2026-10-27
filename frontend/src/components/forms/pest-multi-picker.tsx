"use client";

import { useId, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { PestTypeRow } from "@/lib/api";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Above this many pests the list gets a search box. */
const SEARCH_FROM = 8;

/**
 * Pick several pests at once. Each pest is a checkable chip; the caller owns
 * what a toggle means (the inspection dialog adds or drops that pest's
 * finding row). Names follow the interface language, and the search matches
 * either language so an inspector can type what they see on the label.
 */
export function PestMultiPicker({
  pests,
  selected,
  onToggle,
}: {
  pests: PestTypeRow[] | undefined;
  selected: ReadonlySet<string>;
  onToggle: (pestTypeId: string, checked: boolean) => void;
}) {
  const t = useTranslations("inspections.findings.pestPicker");
  const locale = useLocale();
  const baseId = useId();
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !pests) return pests ?? [];
    return pests.filter(
      (p) =>
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q),
    );
  }, [pests, query]);

  if (!pests) return null;

  return (
    <div className="grid gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">{t("title")}</span>
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {t("count", { count: selected.size })}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      {pests.length >= SEARCH_FROM ? (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("search")}
          aria-label={t("search")}
          autoComplete="off"
        />
      ) : null}
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-wrap gap-2" role="group" aria-label={t("title")}>
          {visible.map((p) => {
            const checked = selected.has(p.id);
            const id = `${baseId}-${p.id}`;
            return (
              <li key={p.id}>
                <label
                  htmlFor={id}
                  className={cn(
                    "flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors",
                    checked ? "border-primary bg-primary/10" : "hover:bg-muted",
                  )}
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    onCheckedChange={(v) => onToggle(p.id, v === true)}
                  />
                  {locale === "ar" ? p.nameAr : p.nameEn}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
