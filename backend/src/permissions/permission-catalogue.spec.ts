import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RoleName } from '../../generated/prisma/enums';
import {
  ADMIN_ONLY,
  PERMISSION_CATALOGUE,
  PERMISSION_KEYS,
  defaultPermissionsFor,
} from './permission-catalogue';
import { definePermissions } from './define-permissions';

/**
 * The default matrix is what every install starts from, and what "Reset to
 * defaults" restores. It was derived route by route from the fixed @Roles
 * lists the controllers carried before permissions became editable, so a
 * change here changes who can do what on every fresh install: make it on
 * purpose, and update this list in the same commit.
 *
 * The second half keeps the frontend in step: the typed key mirror in
 * frontend/src/lib/permissions.ts, and an Arabic and English label for every
 * module and action on the Roles & permissions screen.
 */

const EXPECTED_DEFAULTS: Record<string, string[]> = {
  OPERATIONS_MANAGER: [
    'assets.read',
    'assets.write',
    'branches.read',
    'branches.write',
    'calendar.manageEvents',
    'calendar.view',
    'complaints.read',
    'complaints.resolve',
    'complaints.write',
    'contracts.generateSchedule',
    'contracts.read',
    'contracts.write',
    'customers.delete',
    'customers.managePortal',
    'customers.read',
    'customers.write',
    'dashboard.revenue',
    'dashboard.technicianPerformance',
    'dashboard.view',
    'devices.manage',
    'devices.place',
    'devices.read',
    'devices.recordReadings',
    'expenses.approve',
    'expenses.read',
    'expenses.submit',
    'finance.receivables',
    'hr.decideLeave',
    'hr.manage',
    'hr.view',
    'inspections.complete',
    'inspections.read',
    'inspections.write',
    'inventory.read',
    'inventory.write',
    'invoices.read',
    'leads.delete',
    'leads.manageAll',
    'leads.read',
    'leads.write',
    'marketing.manageCampaigns',
    'marketing.setTargets',
    'marketing.view',
    'planning.agreePlan',
    'planning.createRetreatment',
    'planning.readPlan',
    'planning.writePlan',
    'procurement.approveRequisition',
    'procurement.read',
    'procurement.request',
    'procurement.write',
    'projects.read',
    'projects.write',
    'quality.audit',
    'quality.kpis',
    'quality.manageAudits',
    'quality.manageChecklists',
    'quality.manageIncidents',
    'quality.manageNcr',
    'quality.ownActions',
    'quality.raiseNcr',
    'quality.read',
    'quality.reportIncident',
    'quality.submitChecklist',
    'quotes.read',
    'quotes.write',
    'reports.activity',
    'reports.attendance',
    'reports.collections',
    'reports.complaints',
    'reports.contractVisits',
    'reports.customerHistory',
    'reports.deviceActivity',
    'reports.expenseAnalysis',
    'reports.inspection',
    'reports.marketingAnalysis',
    'reports.materialConsumption',
    'reports.payablesAging',
    'reports.pdf',
    'reports.pestActivity',
    'reports.qualityAudits',
    'reports.receivablesAging',
    'reports.retreatments',
    'reports.revenueAnalysis',
    'reports.salesAnalysis',
    'reports.service',
    'reports.siteHistory',
    'reports.stockAlertLog',
    'reports.stockPosition',
    'reports.stockValuation',
    'reports.technicianVisits',
    'search.use',
    'signatures.signContract',
    'signatures.signInspection',
    'signatures.signWorkOrder',
    'signatures.void',
    'sites.read',
    'sites.write',
    'staff.manageCredentials',
    'staff.read',
    'staff.recordAttendance',
    'stockAlerts.acknowledge',
    'stockAlerts.configure',
    'stockAlerts.notify',
    'stockAlerts.read',
    'teams.read',
    'teams.write',
    'uploads.photos',
    'users.read',
    'visits.list',
    'visits.schedule',
    'visits.view',
    'workOrders.actForOthers',
    'workOrders.execute',
    'workOrders.list',
    'workOrders.review',
    'workOrders.view',
  ],
  SALES: [
    'branches.read',
    'calendar.view',
    'complaints.read',
    'complaints.write',
    'contracts.read',
    'contracts.write',
    'customers.managePortal',
    'customers.read',
    'customers.write',
    'dashboard.view',
    'devices.read',
    'expenses.submit',
    'finance.receivables',
    'inspections.read',
    'inspections.write',
    'invoices.read',
    'leads.manageAll',
    'leads.read',
    'leads.write',
    'marketing.view',
    'planning.agreePlan',
    'planning.readPlan',
    'projects.read',
    'quality.ownActions',
    'quotes.read',
    'quotes.write',
    'reports.contractVisits',
    'reports.customerHistory',
    'reports.deviceActivity',
    'reports.inspection',
    'reports.marketingAnalysis',
    'reports.pdf',
    'reports.pestActivity',
    'reports.receivablesAging',
    'reports.salesAnalysis',
    'reports.siteHistory',
    'search.use',
    'signatures.signContract',
    'sites.read',
    'sites.write',
    'visits.list',
    'visits.view',
    'workOrders.view',
  ],
  SUPERVISOR: [
    'assets.read',
    'branches.read',
    'calendar.manageEvents',
    'calendar.view',
    'complaints.read',
    'contracts.generateSchedule',
    'contracts.read',
    'customers.read',
    'dashboard.technicianPerformance',
    'dashboard.view',
    'devices.manage',
    'devices.place',
    'devices.read',
    'devices.recordReadings',
    'expenses.submit',
    'inspections.complete',
    'inspections.read',
    'inspections.write',
    'inventory.read',
    'planning.agreePlan',
    'planning.createRetreatment',
    'planning.readPlan',
    'planning.writePlan',
    'procurement.read',
    'procurement.request',
    'projects.read',
    'quality.audit',
    'quality.kpis',
    'quality.manageChecklists',
    'quality.manageIncidents',
    'quality.ownActions',
    'quality.raiseNcr',
    'quality.read',
    'quality.reportIncident',
    'quality.submitChecklist',
    'reports.activity',
    'reports.attendance',
    'reports.complaints',
    'reports.contractVisits',
    'reports.customerHistory',
    'reports.deviceActivity',
    'reports.inspection',
    'reports.materialConsumption',
    'reports.pdf',
    'reports.pestActivity',
    'reports.qualityAudits',
    'reports.retreatments',
    'reports.service',
    'reports.siteHistory',
    'reports.stockAlertLog',
    'reports.stockPosition',
    'reports.technicianVisits',
    'search.use',
    'signatures.signInspection',
    'signatures.signWorkOrder',
    'signatures.void',
    'sites.read',
    'staff.read',
    'staff.recordAttendance',
    'stockAlerts.read',
    'teams.read',
    'uploads.photos',
    'visits.list',
    'visits.schedule',
    'visits.view',
    'workOrders.actForOthers',
    'workOrders.execute',
    'workOrders.list',
    'workOrders.review',
    'workOrders.view',
  ],
  TECHNICIAN: [
    'branches.read',
    'calendar.view',
    'devices.place',
    'devices.read',
    'devices.recordReadings',
    'expenses.submit',
    'inspections.complete',
    'inspections.read',
    'inventory.read',
    'planning.readPlan',
    'quality.ownActions',
    'quality.read',
    'quality.reportIncident',
    'reports.inspection',
    'reports.pdf',
    'reports.service',
    'search.use',
    'signatures.signInspection',
    'signatures.signWorkOrder',
    'sites.read',
    'uploads.photos',
    'visits.view',
    'workOrders.execute',
    'workOrders.view',
  ],
  WAREHOUSE: [
    'assets.read',
    'assets.write',
    'branches.read',
    'calendar.view',
    'expenses.submit',
    'inventory.read',
    'inventory.write',
    'procurement.read',
    'procurement.request',
    'procurement.write',
    'quality.ownActions',
    'quality.read',
    'quality.reportIncident',
    'reports.materialConsumption',
    'reports.pdf',
    'reports.stockAlertLog',
    'reports.stockPosition',
    'reports.stockValuation',
    'search.use',
    'stockAlerts.acknowledge',
    'stockAlerts.notify',
    'stockAlerts.read',
    'workOrders.view',
  ],
  FINANCE: [
    'branches.read',
    'calendar.view',
    'contracts.read',
    'customers.read',
    'dashboard.revenue',
    'dashboard.view',
    'expenses.approve',
    'expenses.pay',
    'expenses.read',
    'expenses.submit',
    'finance.manageBills',
    'finance.manageLedger',
    'finance.manageTreasury',
    'finance.paySuppliers',
    'finance.payables',
    'finance.receivables',
    'finance.statements',
    'finance.view',
    'hr.view',
    'invoices.cancel',
    'invoices.read',
    'invoices.recordPayment',
    'invoices.write',
    'marketing.view',
    'payroll.manage',
    'payroll.pay',
    'procurement.approve',
    'procurement.read',
    'quality.ownActions',
    'quotes.read',
    'reports.activity',
    'reports.collections',
    'reports.customerHistory',
    'reports.expenseAnalysis',
    'reports.payablesAging',
    'reports.payrollSummary',
    'reports.pdf',
    'reports.profitability',
    'reports.receivablesAging',
    'reports.retreatments',
    'reports.revenueAnalysis',
    'reports.revenueAndExpenses',
    'reports.salesAnalysis',
    'reports.stockValuation',
    'search.use',
    'workOrders.view',
  ],
  QUALITY_OFFICER: [
    'branches.read',
    'calendar.view',
    'complaints.read',
    'complaints.resolve',
    'complaints.write',
    'customers.read',
    'dashboard.view',
    'devices.read',
    'expenses.submit',
    'inspections.read',
    'inventory.read',
    'planning.createRetreatment',
    'quality.audit',
    'quality.kpis',
    'quality.manageAudits',
    'quality.manageChecklists',
    'quality.manageIncidents',
    'quality.manageNcr',
    'quality.ownActions',
    'quality.raiseNcr',
    'quality.read',
    'quality.reportIncident',
    'quality.submitChecklist',
    'reports.complaints',
    'reports.deviceActivity',
    'reports.pdf',
    'reports.pestActivity',
    'reports.qualityAudits',
    'reports.retreatments',
    'reports.service',
    'reports.stockAlertLog',
    'reports.technicianVisits',
    'search.use',
    'sites.read',
    'staff.read',
    'stockAlerts.notify',
    'stockAlerts.read',
    'uploads.photos',
    'visits.list',
    'visits.view',
    'workOrders.list',
    'workOrders.review',
    'workOrders.view',
  ],
  MARKETING: [
    'branches.read',
    'calendar.view',
    'expenses.submit',
    'leads.read',
    'leads.write',
    'marketing.manageCampaigns',
    'marketing.view',
    'quality.ownActions',
    'reports.marketingAnalysis',
    'reports.pdf',
    'search.use',
  ],
  // The customer portal login holds nothing: the portal is reached through
  // @CustomerOnly routes, never through permissions.
  CUSTOMER: [],
};

describe('permission catalogue — defaults', () => {
  it.each(Object.keys(EXPECTED_DEFAULTS))(
    'grants %s exactly its pre-permissions access',
    (role) => {
      expect([...defaultPermissionsFor(role as RoleName)].sort()).toEqual(
        EXPECTED_DEFAULTS[role],
      );
    },
  );

  it('covers every role but senior management', () => {
    expect(Object.keys(EXPECTED_DEFAULTS).sort()).toEqual(
      Object.values(RoleName)
        .filter((r) => r !== RoleName.SENIOR_MANAGEMENT)
        .sort(),
    );
  });

  it('gives senior management every key', () => {
    expect(defaultPermissionsFor(RoleName.SENIOR_MANAGEMENT)).toEqual([
      ...PERMISSION_KEYS,
    ]);
  });

  it('never grants an admin-only key by default', () => {
    expect([...ADMIN_ONLY]).toEqual(['permissions.manage']);
    for (const role of Object.keys(EXPECTED_DEFAULTS)) {
      expect(defaultPermissionsFor(role as RoleName)).not.toContain(
        'permissions.manage',
      );
    }
  });

  it('has no duplicate keys', () => {
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length);
  });

  it('rejects malformed module and action names at declaration', () => {
    expect(() => definePermissions('Bad-Module', { read: [] })).toThrow();
    expect(() => definePermissions('fine', { 'no.dots': [] })).toThrow();
  });
});

describe('permission catalogue — frontend mirror', () => {
  const frontend = join(__dirname, '../../../frontend');
  // The backend can be checked out or deployed on its own; nothing to compare.
  const run = existsSync(join(frontend, 'src/lib/permissions.ts'))
    ? it
    : it.skip;

  run(
    'lists exactly the catalogue keys in frontend/src/lib/permissions.ts',
    () => {
      const source = readFileSync(
        join(frontend, 'src/lib/permissions.ts'),
        'utf8',
      );
      const block = /PERMISSION_KEYS\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(
        source,
      );
      expect(block).not.toBeNull();
      const mirrored = [...block![1].matchAll(/["']([\w.]+)["']/g)].map(
        (m) => m[1],
      );
      expect(mirrored.sort()).toEqual([...PERMISSION_KEYS].sort());
    },
  );

  run.each(['en', 'ar'])(
    'labels every module and action in %s.json',
    (locale) => {
      const messages = JSON.parse(
        readFileSync(join(frontend, `messages/${locale}.json`), 'utf8'),
      ) as {
        permissions?: {
          modules?: Record<string, string>;
          actions?: Record<string, Record<string, string>>;
        };
      };
      const missing = PERMISSION_CATALOGUE.filter(
        (e) =>
          !messages.permissions?.modules?.[e.module] ||
          !messages.permissions?.actions?.[e.module]?.[e.action],
      ).map((e) => e.key);
      expect(missing).toEqual([]);
    },
  );
});
