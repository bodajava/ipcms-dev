"use client";

import { useEffect } from "react";
import { useSetupStatus } from "@/components/setup/use-setup-status";
import { useRouter } from "@/i18n/navigation";

// The reverse of RequireAuth's setup check: once the wizard has run, this
// page must not be reachable again — it would let a visitor mint a second
// senior-management account with nothing to stop them.
export function SetupGuard() {
  const { data } = useSetupStatus();
  const router = useRouter();

  useEffect(() => {
    if (data?.configured) router.replace("/login");
  }, [data, router]);

  return null;
}
