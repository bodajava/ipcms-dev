"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addTeamMember, createTeam, getBranches, getTechnicians, type TeamRow } from "@/lib/api";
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

/** Creates a field team (manual §13). */
export function NewTeamDialog() {
  const t = useTranslations("teams.form");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [branchId, setBranchId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => createTeam(name, branchId || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
      setOpen(false);
      setName("");
    },
    onError: () => setError(tForms("error")),
  });
  const branches = useQuery({
    queryKey: ["branches"],
    queryFn: getBranches,
    enabled: open,
  });

  if (!can(user?.role, "manageTeams")) return null;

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
      <Field label={t("name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} required />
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
 * Adds someone to a team.
 *
 * The picker is limited to field staff, and anyone already on this team is
 * filtered out — the server rejects both cases, and offering a name that will
 * fail on click is worse than not offering it.
 */
export function AddMemberDialog({
  team,
  onClose,
}: {
  team: TeamRow;
  onClose: () => void;
}) {
  const t = useTranslations("teams.addMemberDialog");
  const tForms = useTranslations("forms");
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: staff } = useQuery({
    queryKey: ["technicians"],
    queryFn: getTechnicians,
  });

  const alreadyIn = new Set(team.members.map((m) => m.user.id));
  const available = staff?.filter((s) => !alreadyIn.has(s.id)) ?? [];

  const mutation = useMutation({
    mutationFn: () => addTeamMember(team.id, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["teams"] });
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
            <DialogDescription>{team.name}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            {available.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noneAvailable")}</p>
            ) : (
              <Field label={t("member")}>
                <Select value={userId} onValueChange={setUserId} required>
                  <SelectTrigger>
                    <SelectValue placeholder={t("memberPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {available.map((s) => (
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
            <Button type="submit" disabled={mutation.isPending || !userId}>
              {mutation.isPending ? tForms("saving") : tForms("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
