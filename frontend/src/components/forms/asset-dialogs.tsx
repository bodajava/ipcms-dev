"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  assignAsset,
  createAsset,
  getBranches,
  getTechnicians,
  serviceAsset,
  type AssetRow,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { can } from "@/lib/permissions";
import { FormDialog, Field } from "@/components/forms/form-dialog";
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

// Mirrors the AssetKind enum in the Prisma schema; a value not in that
// enum is rejected by the server, so this list is not free-form.
const KINDS = [
  "SPRAYER",
  "FOGGER",
  "MONITORING_DEVICE",
  "VEHICLE",
  "OTHER",
] as const;

/** Registers a piece of equipment or a vehicle (manual §12). */
export function NewAssetDialog() {
  const t = useTranslations("assets.form");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>("SPRAYER");
  const [serialNumber, setSerialNumber] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [nextServiceAt, setNextServiceAt] = useState("");
  const [branchId, setBranchId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const branches = useQuery({
    queryKey: ["branches"],
    queryFn: getBranches,
    enabled: open,
  });

  const mutation = useMutation({
    mutationFn: () =>
      createAsset({
        code,
        name,
        kind,
        // A plate belongs to a vehicle and a serial to everything else, so
        // only the relevant one is sent rather than whatever was typed first.
        serialNumber: kind === "VEHICLE" ? undefined : serialNumber || undefined,
        plateNumber: kind === "VEHICLE" ? plateNumber || undefined : undefined,
        nextServiceAt: nextServiceAt
          ? new Date(nextServiceAt).toISOString()
          : undefined,
        branchId: branchId || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      setOpen(false);
      setCode("");
      setName("");
      setSerialNumber("");
      setPlateNumber("");
      setNextServiceAt("");
    },
    onError: () => setError(tForms("error")),
  });

  if (!can(user?.role, "manageAssets")) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
      triggerLabel={t("trigger")}
      title={t("title")}
      isPending={mutation.isPending}
      errorMessage={error}
      onSubmit={() => {
        setError(null);
        mutation.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("code")}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} required />
        </Field>
        <Field label={t("kind")}>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {t(`kinds.${k}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
      </Field>
      {kind === "VEHICLE" ? (
        <Field label={t("plateNumber")}>
          <Input
            value={plateNumber}
            onChange={(e) => setPlateNumber(e.target.value)}
          />
        </Field>
      ) : (
        <Field label={t("serialNumber")}>
          <Input
            value={serialNumber}
            onChange={(e) => setSerialNumber(e.target.value)}
          />
        </Field>
      )}
      <Field label={t("nextServiceAt")}>
        <Input
          type="date"
          value={nextServiceAt}
          onChange={(e) => setNextServiceAt(e.target.value)}
        />
      </Field>
      <Field label={t("branch")}>
        <Select value={branchId} onValueChange={setBranchId}>
          <SelectTrigger><SelectValue placeholder={t("branchPlaceholder")} /></SelectTrigger>
          <SelectContent>{branches.data?.filter((branch) => branch.isActive).map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.code} · {branch.nameAr}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
    </FormDialog>
  );
}

/**
 * Hands the asset to someone or takes it back (العهدة).
 *
 * An asset already held opens as a return, since that is the only sensible
 * next move — reassigning without recording the return would lose the chain
 * of custody the register exists to keep.
 */
export function AssignAssetDialog({
  asset,
  onClose,
}: {
  asset: AssetRow;
  onClose: () => void;
}) {
  const t = useTranslations("assets.assign");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [assignedToId, setAssignedToId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const returning = Boolean(asset.assignedTo);

  const { data: staff } = useQuery({
    queryKey: ["technicians"],
    queryFn: getTechnicians,
    enabled: !returning,
  });

  const mutation = useMutation({
    mutationFn: () => assignAsset(asset.id, returning ? undefined : assignedToId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{returning ? t("returnTitle") : t("assignTitle")}</DialogTitle>
            <DialogDescription>
              {asset.code} — {asset.name}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            {returning ? (
              <p className="text-sm text-muted-foreground">
                {t("returnFrom", { name: asset.assignedTo?.fullName ?? "" })}
              </p>
            ) : (
              <Field label={t("holder")}>
                <Select value={assignedToId} onValueChange={setAssignedToId} required>
                  <SelectTrigger>
                    <SelectValue placeholder={t("holderPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {staff?.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              {tForms("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || (!returning && !assignedToId)}
            >
              {mutation.isPending
                ? tForms("saving")
                : returning
                  ? t("confirmReturn")
                  : t("confirmAssign")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Records maintenance and schedules the next one. */
export function ServiceAssetDialog({
  asset,
  onClose,
}: {
  asset: AssetRow;
  onClose: () => void;
}) {
  const t = useTranslations("assets.service");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const [servicedAt, setServicedAt] = useState(today);
  const [nextServiceAt, setNextServiceAt] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      serviceAsset(asset.id, {
        servicedAt: new Date(servicedAt).toISOString(),
        nextServiceAt: nextServiceAt
          ? new Date(nextServiceAt).toISOString()
          : undefined,
        notes: notes || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["assets"] });
      onClose();
    },
    onError: () => setError(tForms("error")),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {asset.code} — {asset.name}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <Field label={t("servicedAt")}>
              <Input
                type="date"
                value={servicedAt}
                onChange={(e) => setServicedAt(e.target.value)}
                max={today}
                required
              />
            </Field>
            <Field label={t("nextServiceAt")}>
              <Input
                type="date"
                value={nextServiceAt}
                onChange={(e) => setNextServiceAt(e.target.value)}
                min={servicedAt}
              />
            </Field>
            <Field label={t("notes")}>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              {tForms("cancel")}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
