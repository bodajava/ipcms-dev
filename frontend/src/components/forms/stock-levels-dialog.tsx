"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { getProductLevels, putProductLevels, type ProductRow } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

type Draft = Record<string, { reorderLevel: string; targetLevel: string }>;

/**
 * §11 per-warehouse reorder levels. The product's own reorder level watches
 * the company-wide total; these watch one store each, so a van running dry
 * is flagged even while the main store is full.
 */
export function StockLevelsDialog({ product }: { product: ProductRow }) {
  const t = useTranslations("inventory.levels");
  const tForms = useTranslations("forms");
  const tUnit = useTranslations("unit");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({});
  const [error, setError] = useState<string | null>(null);

  const { data: rows, isLoading } = useQuery({
    queryKey: ["products", product.id, "levels"],
    queryFn: () => getProductLevels(product.id),
    enabled: open,
  });

  const value = (warehouseId: string, field: "reorderLevel" | "targetLevel") => {
    const edited = draft[warehouseId]?.[field];
    if (edited !== undefined) return edited;
    const row = rows?.find((r) => r.warehouse.id === warehouseId);
    return row?.[field] != null ? String(Number(row[field])) : "";
  };
  const set = (warehouseId: string, field: "reorderLevel" | "targetLevel", v: string) =>
    setDraft((d) => ({
      ...d,
      [warehouseId]: {
        ...(d[warehouseId] ?? {
          reorderLevel: value(warehouseId, "reorderLevel"),
          targetLevel: value(warehouseId, "targetLevel"),
        }),
        [field]: v,
      },
    }));

  const mutation = useMutation({
    mutationFn: () =>
      putProductLevels(
        product.id,
        (rows ?? [])
          .map((r) => ({
            warehouseId: r.warehouse.id,
            reorderLevel: Number(value(r.warehouse.id, "reorderLevel")) || 0,
            targetLevel: value(r.warehouse.id, "targetLevel")
              ? Number(value(r.warehouse.id, "targetLevel"))
              : null,
          }))
          .filter((l) => l.reorderLevel > 0),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory", "alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["stock-alerts"] });
      setOpen(false);
    },
    onError: () => setError(tForms("error")),
  });

  function submit() {
    setError(null);
    for (const r of rows ?? []) {
      const reorder = Number(value(r.warehouse.id, "reorderLevel")) || 0;
      const target = value(r.warehouse.id, "targetLevel");
      if (reorder > 0 && target !== "" && Number(target) < reorder) {
        return setError(t("validation.target"));
      }
    }
    mutation.mutate();
  }

  const qty = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const name = locale === "ar" ? product.nameAr : product.nameEn;

  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setDraft({});
          setError(null);
          setOpen(true);
        }}
      >
        {t("trigger")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("title")}</DialogTitle>
              <DialogDescription>{t("description", { product: name })}</DialogDescription>
            </DialogHeader>
            <p className="pt-3 text-xs text-muted-foreground">
              {t("companyWide", { level: `${qty.format(Number(product.reorderLevel))} ${tUnit(product.unit)}` })}
            </p>
            <div className="overflow-x-auto py-3">
              <table className="w-full min-w-[28rem] text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="py-2 text-start font-medium">{t("warehouse")}</th>
                    <th className="py-2 text-end font-medium">{t("onHand")}</th>
                    <th className="py-2 text-end font-medium">{t("reorderLevel")}</th>
                    <th className="py-2 text-end font-medium">{t("targetLevel")}</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={4} className="py-4">
                        <div className="h-16 animate-pulse rounded bg-muted" />
                      </td>
                    </tr>
                  ) : (
                    rows?.map((r) => {
                      const reorder = Number(value(r.warehouse.id, "reorderLevel")) || 0;
                      const low = reorder > 0 && Number(r.onHand) <= reorder;
                      return (
                        <tr key={r.warehouse.id} className="border-b last:border-0">
                          <td className="py-2 pe-2">
                            <span className="font-medium">{r.warehouse.name}</span>
                            <bdi className="ms-2 font-mono text-xs text-muted-foreground">{r.warehouse.code}</bdi>
                          </td>
                          <td className={`py-2 text-end tabular-nums ${low ? "font-semibold text-[var(--accent-text)]" : ""}`}>
                            {qty.format(Number(r.onHand))} {tUnit(product.unit)}
                          </td>
                          <td className="py-2 ps-2">
                            <Input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.001"
                              className="ms-auto w-28 text-end"
                              aria-label={`${t("reorderLevel")} — ${r.warehouse.name}`}
                              value={value(r.warehouse.id, "reorderLevel")}
                              onChange={(e) => set(r.warehouse.id, "reorderLevel", e.target.value)}
                            />
                          </td>
                          <td className="py-2 ps-2">
                            <Input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.001"
                              className="ms-auto w-28 text-end"
                              aria-label={`${t("targetLevel")} — ${r.warehouse.name}`}
                              value={value(r.warehouse.id, "targetLevel")}
                              onChange={(e) => set(r.warehouse.id, "targetLevel", e.target.value)}
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {error ? <p className="pb-2 text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={mutation.isPending}>
                {tForms("cancel")}
              </Button>
              <Button type="submit" disabled={mutation.isPending || isLoading}>
                {mutation.isPending ? tForms("saving") : tForms("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
