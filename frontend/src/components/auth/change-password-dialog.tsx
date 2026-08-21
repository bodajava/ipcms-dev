"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { changePassword } from "@/lib/api";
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

// Matches the server's minimum. Checking here as well is only courtesy — the
// server is what enforces it.
const MIN_LENGTH = 8;

/**
 * Changing your own password.
 *
 * The current password is asked for even though you are already signed in:
 * without it a borrowed unlocked screen becomes a permanent takeover.
 *
 * Every other session is signed out by the change, so the dialog says so
 * rather than leaving someone wondering why their phone logged out.
 */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("auth.changePassword");
  const tForms = useTranslations("forms");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const mutation = useMutation({
    mutationFn: () => changePassword({ currentPassword, newPassword }),
    onSuccess: () => setDone(true),
    onError: (e: Error) => setError(e.message),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (newPassword.length < MIN_LENGTH) {
              return setError(t("validation.tooShort", { count: MIN_LENGTH }));
            }
            // Caught here rather than by the server, which has no way to know
            // the second box exists.
            if (newPassword !== confirmPassword) {
              return setError(t("validation.mismatch"));
            }
            mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {done ? t("doneDescription") : t("description")}
            </DialogDescription>
          </DialogHeader>

          {done ? (
            <p className="py-6 text-sm">{t("changed")}</p>
          ) : (
            <div className="grid gap-4 py-4">
              <Field label={t("current")}>
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </Field>
              <Field label={t("new")}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </Field>
              <Field label={t("confirm")}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </Field>
            </div>
          )}

          {error && <p className="pb-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {done ? t("close") : tForms("cancel")}
            </Button>
            {!done && (
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending ? tForms("saving") : t("submit")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
