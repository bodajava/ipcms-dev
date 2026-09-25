/**
 * What the signed-in user may do, for the UI's benefit only — the server
 * checks every request again, and is the actual control.
 *
 * The server sends each user's effective permission keys with the session
 * (role grants plus any personal exceptions, everything for senior
 * management), so the UI hides exactly what the API would refuse. Controls a
 * user cannot use are hidden, not disabled.
 *
 * PERMISSION_KEYS mirrors backend/src/permissions/permission-catalogue.ts.
 * A backend spec fails if the two lists drift, and if a key has no label in
 * messages/{en,ar}.json under `permissions.modules` / `permissions.actions`.
 */
import type { AuthUser } from "@/lib/api";

export const ROLES = {
  SENIOR_MANAGEMENT: "SENIOR_MANAGEMENT",
  OPERATIONS_MANAGER: "OPERATIONS_MANAGER",
  SALES: "SALES",
  SUPERVISOR: "SUPERVISOR",
  TECHNICIAN: "TECHNICIAN",
  WAREHOUSE: "WAREHOUSE",
  FINANCE: "FINANCE",
  QUALITY_OFFICER: "QUALITY_OFFICER",
  MARKETING: "MARKETING",
} as const;

export type Role = keyof typeof ROLES;

/** Every role, in the order role pickers and the matrix show them. */
export const ROLE_LIST = Object.values(ROLES) as Role[];

export const PERMISSION_KEYS = [
  "dashboard.view",
  "dashboard.revenue",
  "dashboard.technicianPerformance",
  "customers.read",
  "customers.write",
  "customers.delete",
  "customers.managePortal",
  "sites.read",
  "sites.write",
  "devices.read",
  "devices.manage",
  "devices.place",
  "devices.recordReadings",
  "inspections.read",
  "inspections.write",
  "inspections.complete",
  "planning.readPlan",
  "planning.writePlan",
  "planning.agreePlan",
  "planning.createRetreatment",
  "marketing.view",
  "marketing.manageCampaigns",
  "marketing.setTargets",
  "leads.read",
  "leads.write",
  "leads.manageAll",
  "leads.delete",
  "quotes.read",
  "quotes.write",
  "contracts.read",
  "contracts.write",
  "contracts.generateSchedule",
  "visits.list",
  "visits.view",
  "visits.schedule",
  "calendar.view",
  "calendar.manageEvents",
  "workOrders.list",
  "workOrders.view",
  "workOrders.execute",
  "workOrders.actForOthers",
  "workOrders.review",
  "uploads.photos",
  "projects.read",
  "projects.write",
  "assets.read",
  "assets.write",
  "teams.read",
  "teams.write",
  "branches.read",
  "branches.write",
  "inventory.read",
  "inventory.write",
  "stockAlerts.read",
  "stockAlerts.acknowledge",
  "stockAlerts.configure",
  "stockAlerts.notify",
  "procurement.read",
  "procurement.write",
  "procurement.approve",
  "procurement.request",
  "procurement.approveRequisition",
  "complaints.read",
  "complaints.write",
  "complaints.resolve",
  "quality.read",
  "quality.reportIncident",
  "quality.manageIncidents",
  "quality.manageChecklists",
  "quality.submitChecklist",
  "quality.audit",
  "quality.manageAudits",
  "quality.raiseNcr",
  "quality.manageNcr",
  "quality.ownActions",
  "quality.kpis",
  "invoices.read",
  "invoices.write",
  "invoices.recordPayment",
  "invoices.cancel",
  "expenses.read",
  "expenses.submit",
  "expenses.approve",
  "expenses.pay",
  "finance.view",
  "finance.manageLedger",
  "finance.manageTreasury",
  "finance.receivables",
  "finance.payables",
  "finance.manageBills",
  "finance.paySuppliers",
  "finance.statements",
  "finance.closeBooks",
  "signatures.signContract",
  "signatures.signInspection",
  "signatures.signWorkOrder",
  "signatures.void",
  "staff.read",
  "staff.recordAttendance",
  "staff.manageCredentials",
  "hr.view",
  "hr.manage",
  "hr.decideLeave",
  "payroll.manage",
  "payroll.approve",
  "payroll.pay",
  "users.read",
  "users.manage",
  "permissions.manage",
  "reports.pdf",
  "reports.materialConsumption",
  "reports.siteHistory",
  "reports.complaints",
  "reports.inspection",
  "reports.service",
  "reports.customerHistory",
  "reports.contractVisits",
  "reports.activity",
  "reports.stockPosition",
  "reports.retreatments",
  "reports.profitability",
  "reports.revenueAndExpenses",
  "reports.deviceActivity",
  "reports.revenueAnalysis",
  "reports.collections",
  "reports.receivablesAging",
  "reports.payablesAging",
  "reports.salesAnalysis",
  "reports.expenseAnalysis",
  "reports.payrollSummary",
  "reports.technicianVisits",
  "reports.pestActivity",
  "reports.stockValuation",
  "reports.stockAlertLog",
  "reports.qualityAudits",
  "reports.attendance",
  "reports.marketingAnalysis",
  "search.use",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

type WithPermissions = Pick<AuthUser, "permissions"> | null | undefined;

/** Whether the user holds the permission. */
export function can(user: WithPermissions, key: PermissionKey): boolean {
  return !!user?.permissions?.includes(key);
}

/** Whether the user holds at least one of the permissions. */
export function canAny(user: WithPermissions, ...keys: PermissionKey[]): boolean {
  return keys.some((key) => can(user, key));
}
