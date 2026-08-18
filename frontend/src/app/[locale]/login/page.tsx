"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { LoginForm } from "@/components/auth/login-form";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { useRouter } from "@/i18n/navigation";

export default function LoginPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  // Already signed in (or just restored a session) — don't sit on the login
  // screen.
  useEffect(() => {
    if (!isLoading && user) router.replace("/");
  }, [isLoading, user, router]);

  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex justify-end gap-2 p-4">
        <LocaleSwitcher />
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <LoginForm onSuccess={() => router.replace("/")} />
      </div>
    </div>
  );
}
