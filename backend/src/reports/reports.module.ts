import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';
import type { Response } from 'express';
import { OfficialReportPdfDto, ReportPdfService } from './report-pdf.service';
import { asStringArray } from '../common/json-array';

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
        pests: i.findings.map((f) => ({
          nameEn: f.pestType.nameEn,
          nameAr: f.pestType.nameAr,
        })),
      })),
      visits: site.visits.map((v) => ({
        id: v.id,
        reference: v.reference,
        status: v.status,
        scheduledAt: v.scheduledAt,
        service: v.serviceType,
        technician: v.technician?.fullName ?? null,
        materials:
          v.workOrder?.materials.map((m) => ({
            productEn: m.batch.product.nameEn,
            productAr: m.batch.product.nameAr,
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

  /**
   * §17 تقرير المعاينة الأولية — the inspection as a document.
   *
   * This is what the customer is shown to justify the plan, so it carries the
   * findings in the order they were recorded along with the risk assessment
   * and recommendations, not a summary of them.
   */
  async inspectionReport(inspectionId: string) {
    const inspection = await this.prisma.inspection.findUnique({
      where: { id: inspectionId },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        site: { select: { id: true, name: true, city: true, address: true } },
        inspector: { select: { id: true, fullName: true } },
        findings: {
          include: { pestType: true, area: { select: { name: true } } },
        },
      },
    });
    if (!inspection) return null;

    return {
      reference: inspection.reference,
      status: inspection.status,
      scheduledAt: inspection.scheduledAt,
      completedAt: inspection.completedAt,
      customer: inspection.customer,
      site: inspection.site,
      inspector: inspection.inspector,
      overallSeverity: inspection.overallSeverity,
      // §4's factor groups, each on its own so the report reads as the
      // checklist the inspector worked through.
      foodAndWaterSources: inspection.foodAndWaterSources,
      entryPoints: inspection.entryPoints,
      hygieneAndStorage: inspection.hygieneAndStorage,
      contributingFactors: inspection.contributingFactors,
      photoUrls: inspection.photoUrls,
      recommendations: inspection.recommendations,
      previousTreatment: inspection.previousTreatment,
      notes: inspection.notes,
      findings: inspection.findings.map((f) => ({
        pestEn: f.pestType.nameEn,
        pestAr: f.pestType.nameAr,
        severity: f.severity,
        area: f.area?.name ?? null,
        locationNote: f.locationNote,
        evidence: f.evidence,
      })),
    };
  }

  /**
   * §17 تقرير الخدمة والمعالجة — what was done on one visit.
   *
   * The materials carry their dosage note: "2 litres of X" and "2 litres of X
   * at 5ml/L" are different records, and only the second one can be checked
   * against the label.
   */
  async serviceReport(workOrderId: string) {
    const workOrder = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
      include: {
        visit: {
          include: {
            site: {
              select: {
                id: true,
                name: true,
                city: true,
                customer: { select: { id: true, name: true } },
              },
            },
            serviceType: { select: { nameEn: true, nameAr: true } },
            technician: { select: { id: true, fullName: true } },
          },
        },
        materials: { include: { batch: { include: { product: true } } } },
        observations: { include: { pestType: true } },
        reviewedBy: { select: { id: true, fullName: true } },
        checklistAnswers: {
          include: { item: true, template: true },
          orderBy: { item: { order: 'asc' } },
        },
      },
    });
    if (!workOrder) return null;

    return {
      reference: workOrder.reference,
      status: workOrder.status,
      startedAt: workOrder.startedAt,
      completedAt: workOrder.completedAt,
      customer: workOrder.visit.site.customer,
      site: {
        id: workOrder.visit.site.id,
        name: workOrder.visit.site.name,
        city: workOrder.visit.site.city,
      },
      service: workOrder.visit.serviceType,
      technician: workOrder.visit.technician,
      treatmentNotes: workOrder.treatmentNotes,
      postServiceAdvice: workOrder.postServiceAdvice,
      photoCount: asStringArray(workOrder.photoUrls).length,
      signed: Boolean(workOrder.customerSignature),
      observations: workOrder.observations.map((observation) => ({
        pestEn: observation.pestType.nameEn,
        pestAr: observation.pestType.nameAr,
        severity: observation.severity,
        locationNote: observation.locationNote,
        notes: observation.notes,
      })),
      materials: workOrder.materials.map((m) => ({
        product: m.batch.product.nameEn,
        productAr: m.batch.product.nameAr,
        batchNo: m.batch.batchNo,
        quantity: m.quantity.toString(),
        unit: m.batch.product.unit,
        dosageNote: m.dosageNote,
      })),
      review: {
        reviewedBy: workOrder.reviewedBy,
        reviewedAt: workOrder.reviewedAt,
        notes: workOrder.reviewNotes,
      },
      checklist: workOrder.checklistAnswers.map((a) => ({
        prompt: a.item.promptEn,
        promptAr: a.item.promptAr,
        isCritical: a.item.isCritical,
        result: a.result,
        note: a.note,
      })),
    };
  }

  /**
   * §17 تقرير تاريخ العميل — every site, contract and visit under one
   * customer, with the totals that make the relationship legible.
   */
  async customerHistory(customerId: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        sites: {
          include: {
            _count: { select: { visits: true, inspections: true } },
          },
        },
        contracts: {
          orderBy: { startDate: 'desc' },
          include: { _count: { select: { visits: true } } },
        },
        complaints: { orderBy: { createdAt: 'desc' } },
        invoices: { orderBy: { dueDate: 'desc' } },
      },
    });
    if (!customer) return null;

    const invoiced = customer.invoices.reduce(
      (sum, i) => sum.add(i.total),
      new Prisma.Decimal(0),
    );
    const paid = customer.invoices.reduce(
      (sum, i) => sum.add(i.amountPaid),
      new Prisma.Decimal(0),
    );

    return {
      customer: {
        id: customer.id,
        code: customer.code,
        name: customer.name,
        type: customer.type,
      },
      totals: {
        sites: customer.sites.length,
        contracts: customer.contracts.length,
        complaints: customer.complaints.length,
        invoiced: invoiced.toString(),
        paid: paid.toString(),
        outstanding: invoiced.sub(paid).toString(),
      },
      sites: customer.sites.map((s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        visits: s._count.visits,
        inspections: s._count.inspections,
      })),
      contracts: customer.contracts.map((c) => ({
        id: c.id,
        reference: c.reference,
        status: c.status,
        startDate: c.startDate,
        endDate: c.endDate,
        visits: c._count.visits,
      })),
      complaints: customer.complaints.map((c) => ({
        reference: c.reference,
        status: c.status,
        subject: c.subject,
        createdAt: c.createdAt,
      })),
    };
  }

  /** §17 تقرير زيارات العقد — was the contract actually served. */
  async contractVisits(contractId: string) {
    const contract = await this.prisma.contract.findUnique({
      where: { id: contractId },
      include: {
        customer: { select: { id: true, name: true } },
        site: { select: { id: true, name: true } },
        visits: {
          orderBy: { scheduledAt: 'asc' },
          include: {
            technician: { select: { fullName: true } },
            serviceType: { select: { nameEn: true } },
            workOrder: { select: { completedAt: true, reviewedAt: true } },
          },
        },
      },
    });
    if (!contract) return null;

    const completed = contract.visits.filter(
      (v) => v.status === 'COMPLETED',
    ).length;
    const missed = contract.visits.filter((v) => v.status === 'MISSED').length;

    return {
      contract: {
        id: contract.id,
        reference: contract.reference,
        status: contract.status,
        startDate: contract.startDate,
        endDate: contract.endDate,
        customer: contract.customer,
        site: contract.site,
      },
      totals: {
        scheduled: contract.visits.length,
        completed,
        missed,
        // Against what was scheduled, not against the contract's promised
        // count — a visit never put on the calendar is a scheduling failure,
        // and this report is about service delivery.
        completionRate:
          contract.visits.length > 0
            ? Math.round((completed / contract.visits.length) * 100)
            : null,
      },
      visits: contract.visits.map((v) => ({
        reference: v.reference,
        status: v.status,
        kind: v.kind,
        scheduledAt: v.scheduledAt,
        completedAt: v.workOrder?.completedAt ?? null,
        reviewedAt: v.workOrder?.reviewedAt ?? null,
        technician: v.technician?.fullName ?? null,
        service: v.serviceType?.nameEn ?? null,
      })),
    };
  }

  /**
   * §17 تقرير الأعمال اليومية والشهرية — what happened in a window.
   *
   * Counts of work actually done, not of records created: a visit scheduled
   * today and carried out next week belongs to next week.
   */
  async activity(from?: string, to?: string) {
    const { start, end } = range(from, to);
    const window = { gte: start, lte: end };

    const [
      visitsCompleted,
      visitsMissed,
      inspectionsCompleted,
      workOrdersReviewed,
      complaintsRaised,
      invoicesIssued,
      payments,
    ] = await Promise.all([
      this.prisma.visit.count({
        where: { status: 'COMPLETED', workOrder: { completedAt: window } },
      }),
      this.prisma.visit.count({
        where: { status: 'MISSED', scheduledAt: window },
      }),
      this.prisma.inspection.count({
        where: { status: 'COMPLETED', completedAt: window },
      }),
      this.prisma.workOrder.count({ where: { reviewedAt: window } }),
      this.prisma.complaint.count({ where: { createdAt: window } }),
      this.prisma.invoice.count({ where: { issueDate: window } }),
      this.prisma.payment.findMany({
        where: { createdAt: window },
        select: { amount: true },
      }),
    ]);

    const collected = payments.reduce(
      (sum, p) => sum.add(p.amount),
      new Prisma.Decimal(0),
    );

    return {
      from: start.toISOString(),
      to: end.toISOString(),
      visitsCompleted,
      visitsMissed,
      inspectionsCompleted,
      workOrdersReviewed,
      complaintsRaised,
      invoicesIssued,
      paymentsRecorded: payments.length,
      collected: collected.toString(),
    };
  }

  /** §17 تقرير المخزون والمخازن — the full position, not just the alerts. */
  async stockPosition() {
    const products = await this.prisma.product.findMany({
      where: { isActive: true },
      orderBy: { nameEn: 'asc' },
      include: {
        batches: {
          include: { warehouse: { select: { id: true, name: true } } },
        },
      },
    });

    const now = new Date();
    const soon = new Date(now.getTime() + 60 * 86_400_000);

    return products.map((p) => {
      const onHand = p.batches.reduce(
        (sum, b) => sum.add(b.quantity),
        new Prisma.Decimal(0),
      );
      return {
        id: p.id,
        code: p.code,
        nameEn: p.nameEn,
        nameAr: p.nameAr,
        kind: p.kind,
        unit: p.unit,
        // §10: what a container holds, so an order can be placed in packs
        // rather than converted by hand.
        packSize: p.packSize?.toString() ?? null,
        packDescription: p.packDescription,
        onHand: onHand.toString(),
        reorderLevel: p.reorderLevel.toString(),
        belowReorder: onHand.lessThanOrEqualTo(p.reorderLevel),
        batches: p.batches
          .filter((b) => b.quantity.greaterThan(0))
          .map((b) => ({
            batchNo: b.batchNo,
            quantity: b.quantity.toString(),
            expiryDate: b.expiryDate,
            // Expired and expiring are different states and are reported as
            // such; collapsing them hides stock that must be pulled today.
            expired: b.expiryDate ? b.expiryDate < now : false,
            expiringSoon: b.expiryDate
              ? b.expiryDate >= now && b.expiryDate <= soon
              : false,
            warehouse: b.warehouse.name,
          })),
      };
    });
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
  constructor(
    private readonly service: ReportsService,
    private readonly pdf: ReportPdfService,
  ) {}

  @Roles(
    ...MANAGEMENT,
    RoleName.SALES,
    RoleName.WAREHOUSE,
    RoleName.FINANCE,
    RoleName.QUALITY_OFFICER,
    RoleName.SUPERVISOR,
    RoleName.TECHNICIAN,
  )
  @Post('pdf')
  @ApiOperation({ summary: 'Generate an official bilingual PDF report' })
  async officialPdf(
    @Body() dto: OfficialReportPdfDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const pdf = await this.pdf.create(dto);
    const filename =
      dto.title
        .normalize('NFKD')
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 80) || 'report';
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', pdf.length);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}.pdf`,
    );
    return pdf;
  }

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

  // The inspection is what justifies the plan to the customer, so sales can
  // read it as well as the field roles.
  @Roles(
    ...MANAGEMENT,
    RoleName.SUPERVISOR,
    RoleName.SALES,
    RoleName.TECHNICIAN,
  )
  @Get('inspection/:id')
  @ApiOperation({ summary: 'The inspection as a document (§17)' })
  inspectionReport(@Param('id') id: string) {
    return this.service.inspectionReport(id);
  }

  @Roles(
    ...MANAGEMENT,
    RoleName.SUPERVISOR,
    RoleName.QUALITY_OFFICER,
    RoleName.TECHNICIAN,
  )
  @Get('service/:workOrderId')
  @ApiOperation({ summary: 'What was done on one visit (§17)' })
  serviceReport(@Param('workOrderId') workOrderId: string) {
    return this.service.serviceReport(workOrderId);
  }

  @Roles(...MANAGEMENT, RoleName.SALES, RoleName.FINANCE, RoleName.SUPERVISOR)
  @Get('customer-history/:customerId')
  @ApiOperation({ summary: 'Everything under one customer (§17)' })
  customerHistory(@Param('customerId') customerId: string) {
    return this.service.customerHistory(customerId);
  }

  @Roles(...MANAGEMENT, RoleName.SALES, RoleName.SUPERVISOR)
  @Get('contract-visits/:contractId')
  @ApiOperation({ summary: 'Was the contract actually served (§17)' })
  contractVisits(@Param('contractId') contractId: string) {
    return this.service.contractVisits(contractId);
  }

  @Roles(...MANAGEMENT, RoleName.SUPERVISOR, RoleName.FINANCE)
  @Get('activity')
  @ApiOperation({ summary: 'Daily and monthly activity (§17)' })
  activity(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.activity(from, to);
  }

  @Roles(...MANAGEMENT, RoleName.WAREHOUSE, RoleName.SUPERVISOR)
  @Get('stock-position')
  @ApiOperation({ summary: 'Full stock position by product (§17)' })
  stockPosition() {
    return this.service.stockPosition();
  }
}

@Module({
  controllers: [ReportsController],
  providers: [ReportsService, ReportPdfService],
})
export class ReportsModule {}
