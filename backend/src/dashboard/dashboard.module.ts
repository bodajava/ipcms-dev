import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { REVENUE_STATUSES } from '../common/revenue';
import { RequirePermission } from '../permissions/require-permission.decorator';
import {
  ComplaintStatus,
  ContractStatus,
  InspectionStatus,
  InvoiceStatus,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  // The manual's §18 "daily management board", computed rather than typed in.
  async summary() {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const in30Days = new Date(now.getTime() + 30 * 86_400_000);
    const in60Days = new Date(now.getTime() + 60 * 86_400_000);

    const [
      visitsToday,
      overdueVisits,
      newInspections,
      activeContracts,
      expiringContracts,
      openComplaints,
      awaitingReview,
      receivables,
      expiringBatches,
      products,
      techniciansOnDuty,
    ] = await Promise.all([
      this.prisma.visit.count({
        where: { scheduledAt: { gte: dayStart, lt: dayEnd } },
      }),
      // Overdue = still not done and the scheduled moment has passed.
      this.prisma.visit.count({
        where: {
          scheduledAt: { lt: dayStart },
          status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
        },
      }),
      this.prisma.inspection.count({
        where: {
          status: {
            in: [InspectionStatus.SCHEDULED, InspectionStatus.IN_PROGRESS],
          },
        },
      }),
      this.prisma.contract.count({ where: { status: ContractStatus.ACTIVE } }),
      this.prisma.contract.count({
        where: {
          status: ContractStatus.ACTIVE,
          endDate: { gte: now, lte: in30Days },
        },
      }),
      this.prisma.complaint.count({
        where: {
          status: { notIn: [ComplaintStatus.CLOSED, ComplaintStatus.RESOLVED] },
        },
      }),
      this.prisma.workOrder.count({
        where: { status: WorkOrderStatus.AWAITING_REVIEW },
      }),
      this.prisma.invoice.findMany({
        where: {
          status: {
            in: [
              InvoiceStatus.ISSUED,
              InvoiceStatus.PARTIALLY_PAID,
              InvoiceStatus.OVERDUE,
            ],
          },
        },
        select: { total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.productBatch.count({
        where: {
          quantity: { gt: 0 },
          expiryDate: { not: null, lte: in60Days },
        },
      }),
      this.prisma.product.findMany({
        where: { isActive: true, reorderLevel: { gt: 0 } },
        select: { reorderLevel: true, batches: { select: { quantity: true } } },
      }),
      // §18 "الفنيون والفرق في العمل": people with work actually under way
      // right now, not everyone rostered. Counted distinctly, because one
      // technician on three visits is one technician on duty.
      this.prisma.visit
        .findMany({
          where: {
            status: VisitStatus.IN_PROGRESS,
            technicianId: { not: null },
          },
          select: { technicianId: true },
          distinct: ['technicianId'],
        })
        .then((rows) => rows.length),
    ]);

    const outstanding = receivables.reduce(
      (sum, i) => sum.add(i.total.sub(i.amountPaid)),
      new Prisma.Decimal(0),
    );
    const overdueAmount = receivables
      .filter((i) => i.dueDate < now)
      .reduce(
        (sum, i) => sum.add(i.total.sub(i.amountPaid)),
        new Prisma.Decimal(0),
      );

    const lowStockCount = products.filter((p) =>
      p.batches
        .reduce((sum, b) => sum.add(b.quantity), new Prisma.Decimal(0))
        .lessThanOrEqualTo(p.reorderLevel),
    ).length;

    return {
      visitsToday,
      overdueVisits,
      newInspections,
      activeContracts,
      expiringContracts,
      openComplaints,
      awaitingReview,
      outstandingAmount: outstanding,
      overdueAmount,
      lowStockCount,
      expiringBatches,
      techniciansOnDuty,
    };
  }

  // Feeds the dashboard's "recent visits" table with the real thing.
  recentVisits(limit = 8) {
    return this.prisma.visit.findMany({
      take: limit,
      orderBy: { scheduledAt: 'desc' },
      include: {
        site: { include: { customer: { select: { id: true, name: true } } } },
        serviceType: { select: { nameEn: true, nameAr: true } },
        technician: { select: { id: true, fullName: true } },
      },
    });
  }

  // §17: revenue and operational volume over a window, for management.
  async revenue(days = 30) {
    const since = new Date(Date.now() - days * 86_400_000);
    const [invoiced, collected, completedVisits] = await Promise.all([
      // Issued invoices only (drafts are not sales yet), and payments that
      // still stand (a bounced cheque is reversed), so these figures agree
      // with the reports center's revenue and collections reports.
      this.prisma.invoice.aggregate({
        where: {
          issueDate: { gte: since },
          status: { in: REVENUE_STATUSES },
        },
        _sum: { total: true },
        _count: true,
      }),
      this.prisma.payment.aggregate({
        where: { paidAt: { gte: since }, reversedAt: null },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.visit.count({
        where: { scheduledAt: { gte: since }, status: VisitStatus.COMPLETED },
      }),
    ]);

    return {
      windowDays: days,
      invoicedTotal: invoiced._sum.total ?? new Prisma.Decimal(0),
      invoiceCount: invoiced._count,
      collectedTotal: collected._sum.amount ?? new Prisma.Decimal(0),
      paymentCount: collected._count,
      completedVisits,
    };
  }

  // §17 technician performance: completed vs assigned.
  async technicianPerformance(days = 30) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.visit.groupBy({
      by: ['technicianId', 'status'],
      where: { scheduledAt: { gte: since }, technicianId: { not: null } },
      _count: true,
    });

    const byTech = new Map<string, { completed: number; total: number }>();
    for (const row of rows) {
      const id = row.technicianId!;
      const entry = byTech.get(id) ?? { completed: 0, total: 0 };
      entry.total += row._count;
      if (row.status === VisitStatus.COMPLETED) entry.completed += row._count;
      byTech.set(id, entry);
    }

    const users = await this.prisma.user.findMany({
      where: { id: { in: [...byTech.keys()] } },
      select: { id: true, fullName: true },
    });

    return users.map((u) => ({
      technicianId: u.id,
      fullName: u.fullName,
      ...byTech.get(u.id)!,
    }));
  }
}

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  @RequirePermission('dashboard.view')
  @Get('summary')
  @ApiOperation({ summary: 'The daily management board (manual §18)' })
  summary() {
    return this.service.summary();
  }

  @RequirePermission('dashboard.view')
  @Get('recent-visits')
  recentVisits(@Query('limit') limit?: string) {
    return this.service.recentVisits(limit ? Number(limit) : undefined);
  }

  @RequirePermission('dashboard.revenue')
  @Get('revenue')
  revenue(@Query('days') days?: string) {
    return this.service.revenue(days ? Number(days) : undefined);
  }

  @RequirePermission('dashboard.technicianPerformance')
  @Get('technician-performance')
  technicianPerformance(@Query('days') days?: string) {
    return this.service.technicianPerformance(days ? Number(days) : undefined);
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
