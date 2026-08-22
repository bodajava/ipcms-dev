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
  manageVisits: [...MANAGEMENT, "SUPERVISOR"] as Role[],
  manageContracts: [...MANAGEMENT, "SALES"] as Role[],
  createComplaint: [...MANAGEMENT, "QUALITY_OFFICER", "SALES"] as Role[],
  manageStock: [...MANAGEMENT, "WAREHOUSE"] as Role[],
  manageInvoices: ["SENIOR_MANAGEMENT", "FINANCE"] as Role[],
  // Field roles carry out inspections; sales books them but does not record
  // what was found.
  completeInspection: [...MANAGEMENT, "SUPERVISOR", "TECHNICIAN"] as Role[],
  manageProjects: [...MANAGEMENT] as Role[],
  manageAssets: [...MANAGEMENT, "WAREHOUSE"] as Role[],
  manageTeams: [...MANAGEMENT] as Role[],
  // §15: anyone in the field can raise an incident — a register only the
  // office can write to is a register that goes quiet.
  reportIncident: [
    ...MANAGEMENT,
    "QUALITY_OFFICER",
    "SUPERVISOR",
    "TECHNICIAN",
    "WAREHOUSE",
  ] as Role[],
  closeIncident: [...MANAGEMENT, "QUALITY_OFFICER", "SUPERVISOR"] as Role[],
  manageStaff: [...MANAGEMENT] as Role[],
  // Mirrors the @Roles on /reports/customer-profitability.
  seeProfitability: ["SENIOR_MANAGEMENT", "FINANCE"] as Role[],
  reviewWork: [...MANAGEMENT, "SUPERVISOR", "QUALITY_OFFICER"] as Role[],
  // Supervisors record their own crew, so they are included alongside
  // management — mirroring the @Roles on POST /staff/attendance.
  recordAttendance: [...MANAGEMENT, "SUPERVISOR"] as Role[],
  // Mirrors the @Roles on /expenses.
  recordExpense: ["SENIOR_MANAGEMENT", "FINANCE", "OPERATIONS_MANAGER"] as Role[],
  // Creating accounts and changing roles is senior management only,
  // mirroring the @Roles on /auth/users.
  manageAccounts: ["SENIOR_MANAGEMENT"] as Role[],
  manageBranches: [...MANAGEMENT] as Role[],
  manageProcurement: [...MANAGEMENT, "WAREHOUSE"] as Role[],
  approveProcurement: ["SENIOR_MANAGEMENT", "FINANCE"] as Role[],
} as const;

export function can(role: string | undefined, action: keyof typeof CAN): boolean {
  if (!role) return false;
  return (CAN[action] as string[]).includes(role);
}

/**
 * Where a role belongs after signing in.
 *
 * Technicians are not on the management dashboard's role list, so landing
 * them there shows a "your role does not have access" page as the first thing
 * they see. Their home is the field view (manual §9).
 */
export function landingPathFor(role: string | undefined): string {
  return role === ROLES.TECHNICIAN ? "/my-day" : "/";
}
