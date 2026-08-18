/**
 * Mirrors the backend's @Roles() matrix (the manual's §19) so the UI does not
 * offer actions the API will reject with a 403.
 *
 * This is presentation only — the guard on the server is the actual control.
 * When a role list changes there, change it here too, or the UI will show a
 * button that fails on click.
 */
export const ROLES = {
  SENIOR_MANAGEMENT: "SENIOR_MANAGEMENT",
  OPERATIONS_MANAGER: "OPERATIONS_MANAGER",
  SALES: "SALES",
  SUPERVISOR: "SUPERVISOR",
  TECHNICIAN: "TECHNICIAN",
  WAREHOUSE: "WAREHOUSE",
  FINANCE: "FINANCE",
  QUALITY_OFFICER: "QUALITY_OFFICER",
} as const;

export type Role = keyof typeof ROLES;

const MANAGEMENT: Role[] = ["SENIOR_MANAGEMENT", "OPERATIONS_MANAGER"];

export const CAN = {
  createCustomer: [...MANAGEMENT, "SALES"] as Role[],
  createSite: [...MANAGEMENT, "SALES"] as Role[],
  createInspection: [...MANAGEMENT, "SALES", "SUPERVISOR"] as Role[],
  createComplaint: [...MANAGEMENT, "QUALITY_OFFICER", "SALES"] as Role[],
  manageStock: [...MANAGEMENT, "WAREHOUSE"] as Role[],
  manageInvoices: ["SENIOR_MANAGEMENT", "FINANCE"] as Role[],
} as const;

export function can(role: string | undefined, action: keyof typeof CAN): boolean {
  if (!role) return false;
  return (CAN[action] as string[]).includes(role);
}
