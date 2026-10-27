"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { confirmPasswordReset, requestPasswordReset } from "@/lib/api";
import { PasswordInput } from "@/components/auth/password-input";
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
import { Label } from "@/components/ui/label";

const MIN_LENGTH = 8;

/**
 * Forgotten password, in two steps: ask for a code by email, then enter the
 * code with a new password. The server answers the first step the same for
 * every address, so this screen cannot be used to find out who has an account.
 */
export function ForgotPasswordDialog({ initialEmail, onClose }: { initialEmail?: string; onClose: () => void }) {
  const t = useTranslations("auth.forgot");
  const tForms = useTranslations("forms");
  const [step, setStep] = useState<"request" | "confirm" | "done">("request");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: () => requestPasswordReset(email.trim()),
    onSuccess: () => setStep("confirm"),
    onError: (e) => setError((e as { status?: number }).status === 429 ? t("rateLimited") : t("error")),
  });
  const confirm = useMutation({
    mutationFn: () => confirmPasswordReset({ email: email.trim(), code: code.trim(), newPassword: password }),
    onSuccess: () => setStep("done"),
    onError: (e) => setError((e as { status?: number }).status === 401 ? t("badCode") : t("error")),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (step === "request") return request.mutate();
    if (!/^\d{6}$/.test(code.trim())) return setError(t("badCode"));
    if (password.length < MIN_LENGTH) return setError(t("tooShort", { count: MIN_LENGTH }));
    confirm.mutate();
  }

  const pending = request.isPending || confirm.isPending;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {step === "request" ? t("requestHelp") : step === "confirm" ? t("confirmHelp") : t("doneHelp")}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            {step !== "done" && (
              <div className="grid gap-1.5">
                <Label htmlFor="reset-email">{t("email")}</Label>
                <Input
                  id="reset-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  readOnly={step === "confirm"}
                  required
                />
              </div>
            )}
            {step === "confirm" && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-code">{t("code")}</Label>
                  <Input
                    id="reset-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    dir="ltr"
                    className="text-center tracking-[0.5em]"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    required
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="reset-password">{t("newPassword")}</Label>
                  <PasswordInput
                    id="reset-password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
              </>
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {step === "done" ? t("close") : tForms("cancel")}
            </Button>
            {step !== "done" && (
              <Button type="submit" disabled={pending}>
                {pending ? tForms("saving") : step === "request" ? t("sendCode") : t("reset")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
