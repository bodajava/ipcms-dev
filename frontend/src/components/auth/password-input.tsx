"use client";

import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Input } from "@/components/ui/input";

/**
 * A password field with a show/hide toggle (a phone keyboard makes typos easy
 * and there is nobody to check the dots) and a caps-lock warning.
 */
export const PasswordInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  function PasswordInput({ onKeyUp, onBlur, ...props }, ref) {
    const t = useTranslations("auth.login");
    const [visible, setVisible] = React.useState(false);
    const [caps, setCaps] = React.useState(false);
    return (
      <div className="grid gap-1.5">
        <div className="relative">
          <Input
            {...props}
            ref={ref}
            type={visible ? "text" : "password"}
            className="pe-12"
            onKeyUp={(e) => {
              setCaps(e.getModifierState("CapsLock"));
              onKeyUp?.(e);
            }}
            onBlur={(e) => {
              setCaps(false);
              onBlur?.(e);
            }}
          />
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? t("hidePassword") : t("showPassword")}
            aria-pressed={visible}
            className="absolute inset-y-0 end-0 flex w-11 items-center justify-center rounded-e-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
        {caps && <p className="text-xs text-muted-foreground">{t("capsLock")}</p>}
      </div>
    );
  },
);
