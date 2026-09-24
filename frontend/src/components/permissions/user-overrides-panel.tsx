"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { getUsers } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserOverridesEditor } from "./user-overrides-editor";

/**
 * The "User exceptions" tab: pick a person, then edit their exceptions.
 * Senior managers are left out (they hold everything) and so is the signed-in
 * user, whom the server will not let edit their own rights.
 */
export function UserOverridesPanel() {
  const t = useTranslations("permissions.overrides");
  const tRoles = useTranslations("staff.roles");
  const { user } = useAuth();
  const users = useQuery({ queryKey: ["users"], queryFn: getUsers });
  const [userId, setUserId] = useState<string>("");

  const candidates = (users.data ?? []).filter(
    (u) => u.role !== "SENIOR_MANAGEMENT" && u.id !== user?.id && u.isActive,
  );

  return (
    <div className="grid gap-4">
      <p className="max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
      <Select value={userId} onValueChange={setUserId}>
        <SelectTrigger className="w-full min-w-0 sm:w-96" aria-label={t("selectUser")}>
          <SelectValue placeholder={t("selectUser")} />
        </SelectTrigger>
        <SelectContent>
          {candidates.map((u) => (
            <SelectItem key={u.id} value={u.id}>
              {u.fullName} · {tRoles(u.role)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {users.isSuccess && candidates.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("noUsers")}</p>
      )}
      {userId && <UserOverridesEditor userId={userId} />}
    </div>
  );
}
