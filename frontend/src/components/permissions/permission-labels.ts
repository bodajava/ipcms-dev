"use client";

import { useTranslations } from "next-intl";
import type { PermissionCatalogueEntry } from "@/lib/api";

export interface ModuleGroup {
  module: string;
  entries: PermissionCatalogueEntry[];
}

/** The catalogue grouped by module, keeping the server's order. */
export function groupByModule(catalogue: PermissionCatalogueEntry[]): ModuleGroup[] {
  const groups: ModuleGroup[] = [];
  for (const entry of catalogue) {
    const last = groups.at(-1);
    if (last?.module === entry.module) last.entries.push(entry);
    else groups.push({ module: entry.module, entries: [entry] });
  }
  return groups;
}

/**
 * Labels for modules and actions. A key the server knows but this build has
 * no label for (a newer backend) falls back to the raw key rather than a
 * missing-message error.
 */
export function usePermissionLabels() {
  const t = useTranslations("permissions");
  return {
    module: (module: string) =>
      t.has(`modules.${module}`) ? t(`modules.${module}`) : module,
    action: (entry: Pick<PermissionCatalogueEntry, "module" | "action" | "key">) =>
      t.has(`actions.${entry.module}.${entry.action}`)
        ? t(`actions.${entry.module}.${entry.action}`)
        : entry.key,
  };
}
