"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { createChecklistTemplate } from "@/lib/api";
import { FormDialog, Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface ItemDraft {
  promptEn: string;
  promptAr: string;
  isCritical: boolean;
  weight: string;
}

const EMPTY_ITEM: ItemDraft = { promptEn: "", promptAr: "", isCritical: false, weight: "1" };

export function ChecklistTemplateDialog() {
  const t = useTranslations("quality.templateForm");
  const tForms = useTranslations("forms");
  const tPurpose = useTranslations("checklistPurpose");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([{ ...EMPTY_ITEM }]);
  // A job-review checklist by default; a QA audit checklist is scored, so it
  // carries a pass mark and per-item weights.
  const [purpose, setPurpose] = useState<"SERVICE" | "QA_AUDIT">("SERVICE");
  const [passMark, setPassMark] = useState("80");

  const create = useMutation({
    mutationFn: () => createChecklistTemplate({
      code: code.trim(),
      nameEn: nameEn.trim(),
      nameAr: nameAr.trim(),
      purpose,
      passMark: purpose === "QA_AUDIT" ? Math.min(100, Math.max(0, Math.round(Number(passMark) || 0))) : undefined,
      items: items.map((item, index) => ({
        promptEn: item.promptEn.trim(),
        promptAr: item.promptAr.trim(),
        isCritical: item.isCritical,
        weight: purpose === "QA_AUDIT" ? Math.min(10, Math.max(1, Math.round(Number(item.weight) || 1))) : undefined,
        order: index + 1,
      })),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["checklist-templates"] });
      setOpen(false);
      setCode(""); setNameEn(""); setNameAr(""); setItems([{ ...EMPTY_ITEM }]); setPurpose("SERVICE"); setPassMark("80");
    },
  });
  const incomplete = !code.trim() || !nameEn.trim() || !nameAr.trim() || items.some((item) => !item.promptEn.trim() || !item.promptAr.trim());

  return (
    <FormDialog open={open} onOpenChange={setOpen} triggerLabel={t("trigger")} title={t("title")} description={t("description")} isPending={create.isPending} errorMessage={create.isError ? tForms("error") : null} onSubmit={() => !incomplete && create.mutate()}>
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("code")}><Input dir="ltr" value={code} onChange={(event) => setCode(event.target.value)} /></Field><Field label={t("purpose")}><Select value={purpose} onValueChange={(v) => setPurpose(v as "SERVICE" | "QA_AUDIT")}><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="SERVICE">{tPurpose("SERVICE")}</SelectItem><SelectItem value="QA_AUDIT">{tPurpose("QA_AUDIT")}</SelectItem></SelectContent></Select></Field></div>
      {purpose === "QA_AUDIT" ? <div className="grid gap-3 sm:grid-cols-2"><Field label={t("passMark")}><Input type="number" inputMode="numeric" min="0" max="100" value={passMark} onChange={(event) => setPassMark(event.target.value)} /></Field></div> : null}
      <div className="grid gap-3 sm:grid-cols-2"><Field label={t("nameEn")}><Input dir="ltr" value={nameEn} onChange={(event) => setNameEn(event.target.value)} /></Field><Field label={t("nameAr")}><Input dir="rtl" value={nameAr} onChange={(event) => setNameAr(event.target.value)} /></Field></div>
      <div className="grid gap-3"><span className="text-sm font-medium">{t("items")}</span>{items.map((item, index) => <div key={index} className="grid gap-2 rounded-lg border p-3"><div className="flex items-center justify-between"><span className="text-xs text-muted-foreground">{t("item", { number: index + 1 })}</span>{items.length > 1 ? <Button type="button" size="icon" variant="ghost" aria-label={t("remove")} onClick={() => setItems((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><Trash2 className="size-4" /></Button> : null}</div><Input dir="ltr" value={item.promptEn} placeholder={t("promptEn")} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, promptEn: event.target.value } : row))} /><Input dir="rtl" value={item.promptAr} placeholder={t("promptAr")} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, promptAr: event.target.value } : row))} /><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={item.isCritical} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, isCritical: event.target.checked } : row))} />{t("critical")}</label>{purpose === "QA_AUDIT" ? <label className="flex items-center gap-2 text-sm">{t("weight")}<Input type="number" inputMode="numeric" min="1" max="10" className="w-20" value={item.weight} onChange={(event) => setItems((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, weight: event.target.value } : row))} /></label> : null}</div>)}</div>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => setItems((rows) => [...rows, { ...EMPTY_ITEM }])}><Plus className="size-4" />{t("addItem")}</Button>
      {incomplete ? <p className="text-xs text-muted-foreground">{t("required")}</p> : null}
    </FormDialog>
  );
}
