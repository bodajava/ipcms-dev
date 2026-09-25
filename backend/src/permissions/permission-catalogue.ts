import { RoleName } from '../../generated/prisma/enums';
import {
  definePermissions,
  NOBODY,
  type KeysOf,
  type PermissionModule,
} from './define-permissions';
import {
  LEAD_PERMISSIONS,
  MARKETING_PERMISSIONS,
} from '../marketing/marketing.permissions';

/**
 * The permission catalogue (نظام الصلاحيات): every right the application can
 * grant, and which roles hold it on a fresh install. This file is the single
 * source of truth. The `Permission` table mirrors it on boot, and an
 * administrator edits the actual role grants from the Roles & permissions
 * screen, so what is written here is only the starting point.
 *
 * The defaults reproduce the fixed role matrix the controllers carried as
 * `@Roles(...)` lists before permissions became editable, route for route.
 * permission-catalogue.spec.ts pins them.
 *
 * ADDING A MODULE'S PERMISSIONS (see also the header of permissions.module.ts):
 *   1. Declare them with `definePermissions('<module>', { <action>: [roles] })`,
 *      either below or in `src/<module>/<module>.permissions.ts` for a new
 *      module, and add the declaration to PERMISSION_MODULES.
 *   2. Put `@RequirePermission('<module>.<action>')` on each route.
 *   3. Mirror the keys in frontend/src/lib/permissions.ts PERMISSION_KEYS and
 *      label them in both message files under `permissions.modules.<module>`
 *      and `permissions.actions.<module>.<action>`. A spec fails until you do.
 * On the next boot the new keys are inserted and their default roles granted,
 * even on installs whose matrix an administrator has already edited.
 */

const {
  OPERATIONS_MANAGER: OM,
  SALES: SA,
  SUPERVISOR: SU,
  TECHNICIAN: TE,
  WAREHOUSE: WH,
  FINANCE: FI,
  QUALITY_OFFICER: QO,
  MARKETING: MK,
} = RoleName;

/** Every role but SENIOR_MANAGEMENT, which holds everything regardless. */
const EVERYONE = [OM, SA, SU, TE, WH, FI, QO, MK];

export const PERMISSION_MODULES = [
  definePermissions('dashboard', {
    view: [OM, SA, SU, FI, QO],
    revenue: [OM, FI],
    technicianPerformance: [OM, SU],
  }),
  // Manual §19: sales owns the customer relationship; management and
  // operations can see everything.
  definePermissions('customers', {
    read: [OM, SA, SU, FI, QO],
    write: [OM, SA],
    delete: [OM],
    // Issue, suspend and restore a customer's portal logins (بوابة العملاء).
    managePortal: [OM, SA],
  }),
  definePermissions('sites', {
    read: [OM, SA, SU, TE, QO],
    write: [OM, SA],
  }),
  definePermissions('inspections', {
    read: [OM, SA, SU, TE, QO],
    write: [OM, SA, SU],
    complete: [OM, SU, TE],
  }),
  definePermissions('planning', {
    readPlan: [OM, SA, SU, TE],
    writePlan: [OM, SU],
    agreePlan: [OM, SA, SU],
    createRetreatment: [OM, SU, QO],
  }),
  // Monitoring devices (§12): bait stations and traps placed at a site and
  // read on every visit.
  definePermissions('devices', {
    read: [OM, SA, SU, TE, QO],
    // Install, edit, retire and label devices; set the site's map location.
    manage: [OM, SU],
    // Pin a device at a GPS position. A technician only while on a job there
    // (enforced server-side).
    place: [OM, SU, TE],
    // Record the device round on a work order.
    recordReadings: [OM, SU, TE],
  }),
  MARKETING_PERMISSIONS,
  LEAD_PERMISSIONS,
  definePermissions('quotes', {
    read: [OM, SA, FI],
    write: [OM, SA],
  }),
  definePermissions('contracts', {
    read: [OM, SA, SU, FI],
    write: [OM, SA],
    generateSchedule: [OM, SU],
  }),
  definePermissions('visits', {
    list: [OM, SA, SU, QO],
    view: [OM, SA, SU, TE, QO],
    schedule: [OM, SU],
  }),
  // The integrated calendar (التقويم). What each source shows is decided by
  // that source's own permission (visits.list, contracts.read, staff.read…);
  // these cover the calendar's own events and tasks.
  definePermissions('calendar', {
    view: EVERYONE,
    // Put events on someone else's, a team's, a branch's or the whole
    // company's calendar, add holidays, and edit anyone's events.
    manageEvents: [OM, SU],
  }),
  definePermissions('workOrders', {
    list: [OM, SU, QO],
    // Was open to any signed-in user before permissions existed; kept that
    // way for every pre-existing role so nothing breaks on upgrade.
    view: [OM, SA, SU, TE, WH, FI, QO],
    execute: [OM, SU, TE],
    // Start or complete a job assigned to another technician.
    actForOthers: [OM, SU],
    review: [OM, SU, QO],
  }),
  definePermissions('uploads', {
    photos: [OM, SU, TE, QO],
  }),
  definePermissions('projects', {
    read: [OM, SA, SU],
    write: [OM],
  }),
  definePermissions('assets', {
    read: [OM, SU, WH],
    write: [OM, WH],
  }),
  definePermissions('teams', {
    read: [OM, SU],
    write: [OM],
  }),
  definePermissions('branches', {
    read: EVERYONE,
    write: [OM],
  }),
  definePermissions('inventory', {
    read: [OM, SU, TE, WH, QO],
    write: [OM, WH],
  }),
  // Stock alerts (تنبيهات المخزون, §11): low stock, expiry and integrity.
  definePermissions('stockAlerts', {
    read: [OM, SU, WH, QO],
    acknowledge: [OM, WH],
    // Expiry warning window and the daily digest hour.
    configure: [OM],
    // Receive stock alerts in the notification bell (and, opted in, by email).
    notify: [OM, WH, QO],
  }),
  definePermissions('procurement', {
    read: [OM, SU, WH, FI],
    write: [OM, WH],
    approve: [FI],
    // Raise a purchase requisition, the internal request before an order.
    request: [OM, SU, WH],
    approveRequisition: [OM],
  }),
  definePermissions('complaints', {
    read: [OM, SA, SU, QO],
    write: [OM, SA, QO],
    resolve: [OM, QO],
  }),
  definePermissions('quality', {
    read: [OM, SU, TE, WH, QO],
    // Anyone in the field can raise an incident. Someone who cannot report a
    // spill because of their job title is how a register goes quiet.
    reportIncident: [OM, SU, TE, WH, QO],
    manageIncidents: [OM, SU, QO],
    manageChecklists: [OM, SU, QO],
    submitChecklist: [OM, SU, QO],
    // Inspection & QA (قسم التفتيش وضمان الجودة).
    // Plan one's own audits, carry them out, and see the audit list.
    audit: [OM, SU, QO],
    // Plan audits for others, cancel them, and the risk-based sample.
    manageAudits: [OM, QO],
    // See the non-conformance register and raise an NCR.
    raiseNcr: [OM, SU, QO],
    // Own the register: owners, due dates, actions, verification, closing.
    manageNcr: [OM, QO],
    // Work the corrective actions one owns, whatever one's role: an action
    // can land on the warehouse or finance as easily as on QA.
    ownActions: EVERYONE,
    kpis: [OM, SU, QO],
  }),
  definePermissions('invoices', {
    read: [OM, SA, FI],
    write: [FI],
    recordPayment: [FI],
    // Cancel an unpaid invoice, or reverse a payment (a bounced cheque).
    cancel: [FI],
  }),
  definePermissions('expenses', {
    // See everyone's claims, not only one's own.
    read: [OM, FI],
    // Anyone who spends company money in the field can claim it back.
    submit: EVERYONE,
    // Never one's own claim, unless senior management (enforced server-side).
    approve: [OM, FI],
    // Pay an approved claim out of a cash box or bank account.
    pay: [FI],
  }),
  // Manual §16/§17: the books. Everything here writes to the general ledger,
  // so by default only finance holds it.
  definePermissions('finance', {
    view: [FI],
    manageLedger: [FI],
    manageTreasury: [FI],
    receivables: [OM, SA, FI],
    payables: [FI],
    manageBills: [FI],
    paySuppliers: [FI],
    statements: [FI],
    // Close a period, change the approval limit, backfill history.
    closeBooks: NOBODY,
  }),
  // Signatures (§9). Reading one follows the document it is on (contracts.read,
  // inspections.read, workOrders.view); these say who may capture and void.
  definePermissions('signatures', {
    signContract: [OM, SA],
    signInspection: [OM, SU, TE],
    signWorkOrder: [OM, SU, TE],
    // Voiding is how a wrong signature is corrected; it is never edited.
    void: [OM, SU],
  }),
  definePermissions('staff', {
    read: [OM, SU, QO],
    recordAttendance: [OM, SU],
    manageCredentials: [OM],
  }),
  // HR (نظام الموارد البشرية). Salaries and bank details sit behind
  // payroll.*, not hr.*, so an HR clerk can keep files without seeing pay.
  definePermissions('hr', {
    // Employee files, departments, the leave register and balances.
    view: [OM, FI],
    // Profiles, departments, leave types, holidays, balances, terminations.
    manage: [OM],
    // Decide anyone's leave. A line manager or department head can always
    // decide their own people's, without this (enforced server-side).
    decideLeave: [OM],
  }),
  definePermissions('payroll', {
    // Salaries, pay components, payroll runs and payslips.
    manage: [FI],
    // Sign off a month's payroll.
    approve: NOBODY,
    // Mark an approved month paid, which posts it to the books.
    pay: [FI],
  }),
  definePermissions('users', {
    read: [OM],
    // Grantable, but whoever holds it still cannot create, promote or edit a
    // senior manager (AuthService enforces that), so it is not an escalation.
    manage: NOBODY,
  }),
  definePermissions('permissions', {
    // Whoever holds this can grant themselves anything, so it never leaves
    // senior management.
    manage: { roles: NOBODY, adminOnly: true },
  }),
  definePermissions('reports', {
    pdf: EVERYONE,
    materialConsumption: [OM, SU, WH],
    siteHistory: [OM, SA, SU],
    complaints: [OM, SU, QO],
    inspection: [OM, SA, SU, TE],
    service: [OM, SU, TE, QO],
    customerHistory: [OM, SA, SU, FI],
    contractVisits: [OM, SA, SU],
    activity: [OM, SU, FI],
    stockPosition: [OM, SU, WH],
    retreatments: [OM, SU, FI, QO],
    profitability: [FI],
    revenueAndExpenses: [FI],
    // Device activity per site, per visit, per device and per zone.
    deviceActivity: [OM, SA, SU, QO],
    // The reports center (نظام التقارير التفصيلية). Each report is its own
    // right, because they cut across modules: someone who may read invoices
    // is not automatically someone who may see the whole company's revenue.
    revenueAnalysis: [OM, FI],
    collections: [OM, FI],
    receivablesAging: [OM, SA, FI],
    // What the company owes its suppliers, by how late (accounts payable).
    payablesAging: [OM, FI],
    salesAnalysis: [OM, SA, FI],
    expenseAnalysis: [OM, FI],
    payrollSummary: [FI],
    technicianVisits: [OM, SU, QO],
    pestActivity: [OM, SA, SU, QO],
    stockValuation: [OM, WH, FI],
    stockAlertLog: [OM, SU, WH, QO],
    qualityAudits: [OM, SU, QO],
    attendance: [OM, SU],
    marketingAnalysis: [OM, SA, MK],
  }),
  definePermissions('search', {
    use: EVERYONE,
  }),
] as const satisfies readonly PermissionModule[];

export type PermissionKey = KeysOf<(typeof PERMISSION_MODULES)[number]>;

export interface CatalogueEntry {
  key: PermissionKey;
  module: string;
  action: string;
  adminOnly: boolean;
  defaultRoles: RoleName[];
}

/** The catalogue flattened, in declaration order. */
export const PERMISSION_CATALOGUE: readonly CatalogueEntry[] =
  PERMISSION_MODULES.flatMap((m: PermissionModule) =>
    Object.entries(m.actions).map(([action, spec]) => ({
      key: `${m.module}.${action}` as PermissionKey,
      module: m.module,
      action,
      adminOnly: spec.adminOnly ?? false,
      defaultRoles: spec.adminOnly
        ? []
        : spec.roles.filter((r) => r !== RoleName.SENIOR_MANAGEMENT),
    })),
  );

export const PERMISSION_KEYS: readonly PermissionKey[] =
  PERMISSION_CATALOGUE.map((e) => e.key);

const KNOWN = new Set<string>(PERMISSION_KEYS);

export function isPermissionKey(value: string): value is PermissionKey {
  return KNOWN.has(value);
}

/** Pinned to SENIOR_MANAGEMENT and never grantable, to prevent self-escalation. */
export const ADMIN_ONLY: ReadonlySet<PermissionKey> = new Set(
  PERMISSION_CATALOGUE.filter((e) => e.adminOnly).map((e) => e.key),
);

/** The role that holds every permission and whose grants cannot be edited. */
export const SUPERUSER_ROLE = RoleName.SENIOR_MANAGEMENT;

/** Default grants per role, derived from the catalogue. */
export function defaultPermissionsFor(role: RoleName): PermissionKey[] {
  if (role === SUPERUSER_ROLE) return [...PERMISSION_KEYS];
  return PERMISSION_CATALOGUE.filter((e) => e.defaultRoles.includes(role)).map(
    (e) => e.key,
  );
}
