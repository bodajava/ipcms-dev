"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { createChecklistTemplate } from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface ItemDraft {
  promptEn: string;
  promptAr: string;
  isCritical: boolean;
}

const EMPTY_ITEM: ItemDraft = { promptEn: "", promptAr: "", isCritical: false };

export function ChecklistTemplateDialog() {
  const t = useTranslations("quality.templateForm");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([{ ...EMPTY_ITEM }]);

  const create = useMutation({
    mutationFn: () => createChecklistTemplate({
      code: code.trim(),
      nameEn: nameEn.trim(),
      nameAr: nameAr.trim(),
      items: items.map((item, index) => ({ ...item, promptEn: item.promptEn.trim(), promptAr: item.promptAr.trim(), order: index + 1 })),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["checklist-templates"] });
      setOpen(false);
      setCode(""); setNameEn(""); setNameAr(""); setItems([{ ...EMPTY_ITEM }]);
    },
  });
  const incomplete = !code.trim() || !nameEn.trim() || !nameAr.trim() || items.some((item) => !item.promptEn.trim() || !item.promptAr.trim());

  return (
    <FormDialog open={open} onOpenChange={setOpen} triggerLabel={t("trigger")} title={t("title")} description={t("description")} isPending={create.isPending} errorMessage={create.isError ? tForms("error") : null} onSubmit={() => !incomplete && create.mutate()}>
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("code")}><Input dir="ltr" value={code} onChange={(event) => setCode(event.target.value)} /></Field><div /></div>
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("nameEn")}><Input dir="ltr" value={nameEn} onChange={(event) => setNameEn(event.target.value)} /></Field><Field label={t("nameAr")}><Input dir="rtl" value={nameAr} onChange={(event) => setNameAr(event.target.value)} /></Field></div>
      <div className="grid gap-3"><span className="text-sm font-medium">{t("items")}</span>{items.map((item, index) => <div key={index} className="grid gap-2 rounded-lg border p-3"><div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">{t("item", { number: index + 1 })}</span>{items.length > 1 ? <Button type="button" size="icon" variant="ghost" aria-label={t("remove")} onClick={() => setItems((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="size-4" /></Button> : null}</div><Input dir="ltr" value={item.promptEn} placeholder={t("promptEn")} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, promptEn: event.target.value } : row))} /><Input dir="rtl" value={item.promptAr} placeholder={t("promptAr")} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, promptAr: event.target.value } : row))} /><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={item.isCritical} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, isCritical: event.target.checked } : row))} />{t("critical")}</label></div>)}</div>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setItems((rows) => [...rows, { ...EMPTY_ITEM }])}><Plus className="size-4" />{t("addItem")}</Button>
      {incomplete ? <p className="text-xs text-muted-foreground">{t("required")}</p> : null}
    </FormDialog>
  );
}
