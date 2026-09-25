import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RoleName } from '../../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { PermissionsService } from '../../permissions/permissions.service';
import { CompanyProfileService } from '../../pdf/company-profile.service';
import type { JwtPayload } from '../../auth/jwt-payload.interface';
import { FinanceReports } from './finance-reports';
import { OperationsReports } from './operations-reports';
import { ResourceReports } from './resource-reports';
import { resolveAsOf, resolveWindow } from './report-window';
import {
  REPORT_KEYS,
  type ReportContext,
  type ReportDefinition,
  type ReportFilters,
  type ReportKey,
  type ReportResult,
} from './report-types';

/** Rows a report returns to the page or a CSV; beyond this it is cut. */
export const ROW_CAP = 5000;

/**
 * Roles whose reports are confined to their own branch when their account
 * has one. A branch supervisor or storekeeper runs one branch; the other
 * roles work across the company.
 */
export const BRANCH_BOUND_ROLES: RoleName[] = [
  RoleName.SUPERVISOR,
  RoleName.WAREHOUSE,
];

export function isReportKey(key: string): key is ReportKey {
  return (REPORT_KEYS as readonly string[]).includes(key);
}

/**
 * The reports center (نظام التقارير التفصيلية): one registry of reports, each
 * with its own permission and the filters it understands, run through one
 * pipeline — window, branch scope, permission, row cap — so every report
 * behaves the same on screen, in CSV and in PDF.
 */
@Injectable()
export class ReportCenterService {
  readonly registry: Record<ReportKey, ReportDefinition>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly company: CompanyProfileService,
    finance: FinanceReports,
    operations: OperationsReports,
    resources: ResourceReports,
  ) {
    const R = ['range', 'branch'] as const;
    this.registry = {
      revenue: {
        key: 'revenue',
        category: 'finance',
        permission: 'reports.revenueAnalysis',
        filters: [...R, 'customer'],
        run: (c) => finance.revenue(c),
      },
      collections: {
        key: 'collections',
        category: 'finance',
        permission: 'reports.collections',
        filters: [...R, 'customer'],
        run: (c) => finance.collections(c),
      },
      aging: {
        key: 'aging',
        category: 'finance',
        permission: 'reports.receivablesAging',
        filters: ['asOf', 'branch', 'customer'],
        run: (c) => finance.aging(c),
      },
      payables: {
        key: 'payables',
        category: 'finance',
        permission: 'reports.payablesAging',
        filters: ['asOf', 'branch'],
        run: (c) => finance.payables(c),
      },
      sales: {
        key: 'sales',
        category: 'finance',
        permission: 'reports.salesAnalysis',
        filters: [...R, 'customer'],
        run: (c) => finance.sales(c),
      },
      expenses: {
        key: 'expenses',
        category: 'finance',
        permission: 'reports.expenseAnalysis',
        filters: R,
        run: (c) => finance.expenses(c),
      },
      payroll: {
        key: 'payroll',
        category: 'people',
        permission: 'reports.payrollSummary',
        filters: ['range'],
        run: (c) => finance.payroll(c),
      },
      'technician-visits': {
        key: 'technician-visits',
        category: 'operations',
        permission: 'reports.technicianVisits',
        filters: [...R, 'customer', 'site', 'technician'],
        run: (c) => operations.technicianVisits(c),
      },
      'pest-activity': {
        key: 'pest-activity',
        category: 'operations',
        permission: 'reports.pestActivity',
        filters: [...R, 'customer', 'site', 'technician', 'pest'],
        run: (c) => operations.pestActivity(c),
      },
      'device-activity': {
        key: 'device-activity',
        category: 'operations',
        permission: 'reports.deviceActivity',
        filters: [...R, 'customer', 'site', 'technician'],
        run: (c) => operations.deviceActivity(c),
      },
      'material-consumption': {
        key: 'material-consumption',
        category: 'inventory',
        permission: 'reports.materialConsumption',
        filters: [...R, 'customer', 'site', 'technician', 'warehouse'],
        run: (c) => resources.materialConsumption(c),
      },
      'stock-valuation': {
        key: 'stock-valuation',
        category: 'inventory',
        permission: 'reports.stockValuation',
        filters: ['branch', 'warehouse'],
        run: (c) => resources.stockValuation(c),
      },
      'stock-alerts': {
        key: 'stock-alerts',
        category: 'inventory',
        permission: 'reports.stockAlertLog',
        filters: [...R, 'warehouse'],
        run: (c) => resources.stockAlerts(c),
      },
      complaints: {
        key: 'complaints',
        category: 'quality',
        permission: 'reports.complaints',
        filters: [...R, 'customer', 'site'],
        run: (c) => operations.complaints(c),
      },
      'quality-audits': {
        key: 'quality-audits',
        category: 'quality',
        permission: 'reports.qualityAudits',
        filters: [...R, 'customer', 'site', 'technician'],
        run: (c) => operations.qualityAudits(c),
      },
      attendance: {
        key: 'attendance',
        category: 'people',
        permission: 'reports.attendance',
        filters: [...R, 'technician'],
        run: (c) => resources.attendance(c),
      },
      marketing: {
        key: 'marketing',
        category: 'growth',
        permission: 'reports.marketingAnalysis',
        filters: R,
        run: (c) => resources.marketing(c),
      },
    };
  }

  /** The catalogue the hub page draws: every report the caller may run. */
  async catalogue(user: JwtPayload) {
    const granted = await this.permissions.forUser(user);
    const scope = await this.branchScope(user);
    return {
      lockedBranchId: scope,
      reports: REPORT_KEYS.filter((k) =>
        granted.has(this.registry[k].permission),
      ).map((k) => ({
        key: k,
        category: this.registry[k].category,
        filters: this.registry[k].filters,
      })),
    };
  }

  /** The branch a branch-bound caller is confined to, or null. */
  async branchScope(user: JwtPayload): Promise<string | null> {
    if (!BRANCH_BOUND_ROLES.includes(user.role)) return null;
    const row = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { branchId: true },
    });
    return row?.branchId ?? null;
  }

  async run(
    key: string,
    raw: ReportFilters & { locale?: 'ar' | 'en' },
    user: JwtPayload,
  ): Promise<ReportResult> {
    if (!isReportKey(key)) throw new NotFoundException('No such report');
    const def = this.registry[key];
    const granted = await this.permissions.forUser(user);
    if (!granted.has(def.permission))
      throw new ForbiddenException({
        statusCode: 403,
        message: 'Missing permission',
        required: [def.permission],
      });

    // Only the filters this report understands are applied, so a stale
    // query string from another report cannot quietly narrow this one.
    const allowed = new Set(def.filters);
    const filters: ReportFilters = {
      from: allowed.has('range') ? raw.from : undefined,
      to: allowed.has('range') ? raw.to : undefined,
      groupBy: allowed.has('range') ? raw.groupBy : undefined,
      asOf: allowed.has('asOf') ? raw.asOf : undefined,
      branchId: allowed.has('branch') ? raw.branchId : undefined,
      customerId: allowed.has('customer') ? raw.customerId : undefined,
      siteId: allowed.has('site') ? raw.siteId : undefined,
      technicianId: allowed.has('technician') ? raw.technicianId : undefined,
      pestTypeId: allowed.has('pest') ? raw.pestTypeId : undefined,
      warehouseId: allowed.has('warehouse') ? raw.warehouseId : undefined,
    };
    if (allowed.has('branch')) {
      const own = await this.branchScope(user);
      if (own) {
        if (filters.branchId && filters.branchId !== own)
          throw new ForbiddenException('Reports are limited to your branch');
        filters.branchId = own;
      }
    }

    const window = resolveWindow(filters.from, filters.to, filters.groupBy);
    const asOf = resolveAsOf(filters.asOf);
    const ctx: ReportContext = {
      window,
      asOf,
      filters,
      locale: raw.locale === 'ar' ? 'ar' : 'en',
      user,
    };
    const [body, profile] = await Promise.all([
      def.run(ctx),
      this.company.get(),
    ]);
    const totalRows = body.rows.length;
    return {
      key,
      generatedAt: new Date().toISOString(),
      window: allowed.has('range')
        ? { from: window.from, to: window.to, groupBy: window.groupBy }
        : null,
      asOf: allowed.has('asOf') ? asOf.day : null,
      currency: profile.currency,
      summary: body.summary,
      chart: body.chart,
      columns: body.columns,
      rows: body.rows.slice(0, ROW_CAP),
      totalRows,
      truncated: totalRows > ROW_CAP,
      warnings: body.warnings ?? [],
    };
  }
}
