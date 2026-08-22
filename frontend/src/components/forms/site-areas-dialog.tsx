"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  addSiteArea,
  getSite,
  removeSiteArea,
  updateSiteArea,
  type SiteAreaRow,
  type SiteRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { Field } from "@/components/forms/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const AREA_KINDS = ["BUILDING", "FLOOR", "ZONE", "ROOM"] as const;

export function SiteAreasDialog({ site, onClose }: { site: SiteRow; onClose: () => void }) {
  const t = useTranslations("sites.areas");
  const tForms = useTranslations("forms");
  const { user } = useAuth();
  const mayManage = can(user?.role, "createSite");
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<SiteAreaRow | null>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<(typeof AREA_KINDS)[number]>("BUILDING");
  const [parentId, setParentId] = useState("");
  const [areaSqm, setAreaSqm] = useState("");

  const detail = useQuery({
    queryKey: ["site", site.id],
    queryFn: () => getSite(site.id),
  });

  function resetForm() {
    setEditing(null);
    setName("");
    setKind("BUILDING");
    setParentId("");
    setAreaSqm("");
  }

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        kind,
        parentId: parentId || undefined,
        areaSqm: areaSqm ? Number(areaSqm) : undefined,
      };
      return editing
        ? updateSiteArea(site.id, editing.id, input)
        : addSiteArea(site.id, input);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["site", site.id] }),
        queryClient.invalidateQueries({ queryKey: ["sites"] }),
      ]);
      resetForm();
    },
  });

  const remove = useMutation({
    mutationFn: (areaId: string) => removeSiteArea(site.id, areaId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["site", site.id] }),
        queryClient.invalidateQueries({ queryKey: ["sites"] }),
      ]);
    },
  });

  function beginEdit(area: SiteAreaRow) {
    setEditing(area);
    setName(area.name);
    setKind(area.kind as (typeof AREA_KINDS)[number]);
    setParentId(area.parentId ?? "");
    setAreaSqm(area.areaSqm ?? "");
  }

  const areas = detail.data?.areas ?? [];
  const parentName = new Map(areas.map((area) => [area.id, area.name]));
  const error = save.isError || remove.isError;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{site.customer.name} — {site.name}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          {detail.isLoading ? (
            <div className="h-24 animate-pulse rounded-lg bg-muted" />
          ) : areas.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              {t("empty")}
            </p>
          ) : (
            <div className="grid gap-2">
              {areas.map((area) => (
                <div
                  key={area.id}
                  className="flex min-w-0 items-center gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{area.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`kinds.${area.kind}`)}
                      {area.parentId ? ` · ${t("inside", { parent: parentName.get(area.parentId) ?? "—" })}` : ""}
                      {area.areaSqm ? ` · ${area.areaSqm} ${t("sqm")}` : ""}
                    </p>
                  </div>
                  {mayManage ? (
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("edit")}
                        onClick={() => beginEdit(area)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("remove")}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(area.id)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        {mayManage ? (
          <form
            className="grid gap-3 rounded-lg bg-muted/40 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) save.mutate();
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-medium">{editing ? t("editTitle") : t("addTitle")}</h3>
              {editing ? (
                <Button type="button" size="sm" variant="ghost" onClick={resetForm}>
                  {tForms("cancel")}
                </Button>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("name")}>
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </Field>
              <Field label={t("kind")}>
                <Select value={kind} onValueChange={(value) => setKind(value as typeof kind)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {AREA_KINDS.map((value) => (
                      <SelectItem key={value} value={value}>{t(`kinds.${value}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={t("parent")}>
                <Select value={parentId} onValueChange={setParentId}>
                  <SelectTrigger><SelectValue placeholder={t("noParent")} /></SelectTrigger>
                  <SelectContent>
                    {areas.filter((area) => area.id !== editing?.id).map((area) => (
                      <SelectItem key={area.id} value={area.id}>{area.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={t("areaSqm")}>
                <Input
                  type="number"
                  min="0"
                  inputMode="decimal"
                  value={areaSqm}
                  onChange={(event) => setAreaSqm(event.target.value)}
                />
              </Field>
            </div>
            <Button type="submit" className="justify-self-start" disabled={!name.trim() || save.isPending}>
              <Plus className="size-4" />
              {editing ? t("update") : t("add")}
            </Button>
          </form>
        ) : null}

        {error ? <p className="text-sm text-destructive">{t("error")}</p> : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{tForms("close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
