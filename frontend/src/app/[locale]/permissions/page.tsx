"use client";

import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { DashboardShell } from "@/components/dashboard/shell";
import { RolePermissionMatrix } from "@/components/permissions/role-permission-matrix";
import { UserOverridesPanel } from "@/components/permissions/user-overrides-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { can } from "@/lib/permissions";

/**
 * Roles & permissions (الأدوار والصلاحيات): the role matrix, and per-person
 * exceptions. Senior management only — whoever can edit this can grant
 * themselves anything, which is why the permission never leaves that role.
 */
export default function PermissionsPage() {
  const t = useTranslations("permissions");
  const { user } = useAuth();

  return (
    <DashboardShell title={t("title")} subtitle={t("subtitle")}>
      {can(user, "permissions.manage") ? (
        <Tabs defaultValue="matrix">
          <TabsList>
            <TabsTrigger value="matrix">{t("tabs.matrix")}</TabsTrigger>
            <TabsTrigger value="users">{t("tabs.users")}</TabsTrigger>
          </TabsList>
          <TabsContent value="matrix">
            <RolePermissionMatrix />
          </TabsContent>
          <TabsContent value="users">
            <UserOverridesPanel />
          </TabsContent>
        </Tabs>
      ) : (
        <p className="text-sm text-muted-foreground">{t("forbidden")}</p>
      )}
    </DashboardShell>
  );
}
