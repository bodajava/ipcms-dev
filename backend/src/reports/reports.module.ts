import {
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';

/**
 * The reports the manual names in §17 that the dashboard did not already
 * cover.
 *
 * §17 lists fifteen; revenue, technician performance, expiring contracts and
 * outstanding balances were already served from the dashboard module. These
 * are the operational histories — what was used, what was done at a site, and
 * how complaints resolved — which §21 calls out as the point of the system:
 * tying pesticide consumption to actual work, and keeping a complete history
 * per site.
 */

// Dates arrive as query strings. An unparseable one should not silently widen
// the window to all time, so it falls back to an explicit default range.
function range(from?: string, to?: string) {
  const end = to ? new Date(to) : new Date();
  const start = from
    ? new Date(from)
    : new Date(end.getTime() - 90 * 86_400_000);
  const valid = (d: Date) => !Number.isNaN(d.getTime());
  const safeEnd = valid(end) ? end : new Date();
  const safeStart = valid(start)
    ? start
    : new Date(safeEnd.getTime() - 90 * 86_400_000);
  return { start: safeStart, end: safeEnd };
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * §17 تقرير استهلاك المبيدات والخامات — what was actually used, by product.
   *
   * Consumption is read from the materials recorded against work orders, not
   * from stock movements: the movement says a batch left the shelf, the work
   * order says it went onto a job. §21 asks for the second one.
   */
  async materialConsumption(from?: string, to?: string) {
    const { start, end } = range(from, to);

    const materials = await this.prisma.workOrderMaterial.findMany({
      where: { workOrder: { completedAt: { gte: start, lte: end } } },
      include: {
        batch: { include: { product: true } },
        workOrder: { select: { id: true, reference: true } },
      },
    });

    // Grouped in memory rather than by SQL: the join spans batch → product,
    // and these volumes are per-quarter, not per-second.
    const byProduct = new Map<
      string,
      {
        productId: string;
        code: string;
        nameEn: string;
        nameAr: string;
        unit: string;
        quantity: Prisma.Decimal;
        workOrders: Set<string>;
      }
    >();

    for (const m of materials) {
      const p = m.batch.product;
      const row = byProduct.get(p.id) ?? {
        productId: p.id,
        code: p.code,
        nameEn: p.nameEn,
        nameAr: p.nameAr,
        unit: p.unit,
        quantity: new Prisma.Decimal(0),
        workOrders: new Set<string>(),
      };
      row.quantity = row.quantity.add(m.quantity);
      row.workOrders.add(m.workOrderId);
      byProduct.set(p.id, row);
    }

    return {
      from: start.toISOString(),
      to: end.toISOString(),
      items: [...byProduct.values()]
        .map((r) => ({
          productId: r.productId,
          code: r.code,
          nameEn: r.nameEn,
          nameAr: r.nameAr,
          unit: r.unit,
          quantity: r.quantity.toString(),
          workOrderCount: r.workOrders.size,
        }))
        .sort((a, b) => Number(b.quantity) - Number(a.quantity)),
    };
  }

  /**
   * §17 تقرير تاريخ الموقع — everything that has happened at one site.
   *
   * The manual's stated value (§21) is "a complete history for every site and
   * service", so this is deliberately one site at a time and complete, rather
   * than a paginated slice across all of them.
   */
  async siteHistory(siteId: string) {
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      include: {
        customer: { select: { id: true, name: true } },
        inspections: {
          orderBy: { scheduledAt: 'desc' },
          include: { findings: { include: { pestType: true } } },
        },
        visits: {
          orderBy: { scheduledAt: 'desc' },
          include: {
            serviceType: { select: { nameEn: true, nameAr: true } },
            technician: { select: { fullName: true } },
            workOrder: {
              include: {
                materials: {
                  include: { batch: { include: { product: true } } },
                },
              },
            },
          },
        },
        complaints: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!site) return null;

    return {
      site: {
        id: site.id,
        name: site.name,
        city: site.city,
        customer: site.customer,
      },
      inspections: site.inspections.map((i) => ({
        id: i.id,
        reference: i.reference,
        status: i.status,
        scheduledAt: i.scheduledAt,
        overallSeverity: i.overallSeverity,
        pests: i.findings.map((f) => f.pestType.nameEn),
      })),
      visits: site.visits.map((v) => ({
        id: v.id,
        reference: v.reference,
        status: v.status,
        scheduledAt: v.scheduledAt,
        service: v.serviceType?.nameEn ?? null,
        technician: v.technician?.fullName ?? null,
        materials:
          v.workOrder?.materials.map((m) => ({
            product: m.batch.product.nameEn,
            quantity: m.quantity.toString(),
            unit: m.batch.product.unit,
          })) ?? [],
      })),
      complaints: site.complaints.map((c) => ({
        id: c.id,
        reference: c.reference,
        status: c.status,
        severity: c.severity,
        subject: c.subject,
        rootCause: c.rootCause,
        createdAt: c.createdAt,
      })),
    };
  }

  /**
   * §17 تقرير الشكاوى وإعادة المعالجة.
   *
   * Counts alone would hide the thing worth managing, so this reports how
   * long complaints took to resolve and what the recurring root causes were —
   * §14 makes the root cause mandatory precisely so this is answerable.
   */
  async complaints(from?: string, to?: string) {
    const { start, end } = range(from, to);

    const rows = await this.prisma.complaint.findMany({
      where: { createdAt: { gte: start, lte: end } },
      include: {
        customer: { select: { name: true } },
        site: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const resolved = rows.filter((c) => c.resolvedAt);

    // A complaint cannot be resolved before it was raised. Averaging such a
    // row silently drags the mean down and hides the bad record, so they are
    // excluded and counted instead — the number is reported, not swallowed.
    const measurable = resolved.filter(
      (c) => c.resolvedAt!.getTime() >= c.createdAt.getTime(),
    );
    const totalDays = measurable.reduce(
      (sum, c) =>
        sum + (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 86_400_000,
      0,
    );

    const byRootCause = new Map<string, number>();
    for (const c of rows) {
      if (!c.rootCause) continue;
      const key = c.rootCause.trim().toLowerCase();
      byRootCause.set(key, (byRootCause.get(key) ?? 0) + 1);
    }

    const bySeverity: Record<string, number> = {};
    for (const c of rows) {
      bySeverity[c.severity] = (bySeverity[c.severity] ?? 0) + 1;
    }

    return {
      from: start.toISOString(),
      to: end.toISOString(),
      total: rows.length,
      open: rows.filter((c) => c.status === 'OPEN').length,
      resolvedCount: resolved.length,
      // Null rather than 0 when nothing has resolved: an average of no
      // samples is not zero days.
      averageDaysToResolve:
        measurable.length > 0
          ? Number((totalDays / measurable.length).toFixed(1))
          : null,
      // Non-zero means some rows have a resolution date before their creation
      // date, which is a data fault worth chasing rather than hiding.
      inconsistentDates: resolved.length - measurable.length,
      bySeverity,
      topRootCauses: [...byRootCause.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([cause, count]) => ({ cause, count })),
      items: rows.map((c) => ({
        id: c.id,
        reference: c.reference,
        status: c.status,
        severity: c.severity,
        subject: c.subject,
        customer: c.customer.name,
        site: c.site?.name ?? null,
        rootCause: c.rootCause,
        correctiveAction: c.correctiveAction,
        createdAt: c.createdAt,
        resolvedAt: c.resolvedAt,
      })),
    };
  }
}

const MANAGEMENT = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
] as const;

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  @Roles(...MANAGEMENT, RoleName.WAREHOUSE, RoleName.SUPERVISOR)
  @Get('material-consumption')
  @ApiOperation({ summary: 'Pesticide and material usage by product (§17)' })
  materialConsumption(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.materialConsumption(from, to);
  }

  @Roles(...MANAGEMENT, RoleName.SUPERVISOR, RoleName.SALES)
  @Get('site-history/:siteId')
  @ApiOperation({ summary: 'Everything recorded at one site (§17)' })
  siteHistory(@Param('siteId') siteId: string) {
    return this.service.siteHistory(siteId);
  }

  @Roles(...MANAGEMENT, RoleName.QUALITY_OFFICER, RoleName.SUPERVISOR)
  @Get('complaints')
  @ApiOperation({ summary: 'Complaint resolution and root causes (§17)' })
  complaints(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.complaints(from, to);
  }
}

@Module({
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
