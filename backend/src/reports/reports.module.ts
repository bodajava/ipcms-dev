import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Optional,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { Prisma } from '../../generated/prisma/client';
import type { Response } from 'express';
import { OfficialReportPdfDto } from '../pdf/pdf.dto';
import { PdfModule } from '../pdf/pdf.module';
import { PdfRendererService } from '../pdf/pdf-renderer.service';
import { CompanyProfileService } from '../pdf/company-profile.service';
import { pdfResponse } from '../pdf/pdf-response';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { AuditBody } from '../audit/audit-body.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { asStringArray } from '../common/json-array';
import {
  SignaturesModule,
  SignaturesService,
} from '../signatures/signatures.module';
import { StorageService } from '../storage/storage.service';
import { SignatureParty, SignatureSubject } from '../../generated/prisma/enums';
import { ReportCenterController } from './center/report-center.controller';
import { ReportCenterService } from './center/report-center.service';
import { FinanceReports } from './center/finance-reports';
import { OperationsReports } from './center/operations-reports';
import { ResourceReports } from './center/resource-reports';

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
  // Signatures and storage are optional so the specs can build the service
  // from a Prisma stub alone; in the app both are always injected.
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly signatures?: SignaturesService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private signaturesOn(subject: SignatureSubject, id: string) {
    return this.signatures
      ? this.signatures.forSubject(subject, id)
      : Promise.resolve([]);
  }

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

    const photoKeys = asStringArray(inspection.photoUrls);
    return {
      id: inspection.id,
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
      // Keys are stored; what leaves the API is a viewable (on S3, signed) URL.
      photoUrls: this.storage
        ? await this.storage.resolveUrls(photoKeys)
        : photoKeys,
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
      signatures: await this.signaturesOn(
        SignatureSubject.INSPECTION,
        inspection.id,
      ),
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
        deviceReadings: {
          include: {
            device: {
              select: {
                code: true,
                type: true,
                area: { select: { name: true } },
              },
            },
            pestType: { select: { nameEn: true, nameAr: true } },
          },
          orderBy: { device: { code: 'asc' } },
        },
      },
    });
    if (!workOrder) return null;
    const activeAtSite = await this.prisma.monitoringDevice.count({
      where: { siteId: workOrder.visit.site.id, isActive: true },
    });
    const readings = workOrder.deviceReadings;

    const signatures = await this.signaturesOn(
      SignatureSubject.WORK_ORDER,
      workOrder.id,
    );
    return {
      id: workOrder.id,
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
      // The legacy column still counts for work orders signed before
      // signatures became their own records.
      signed:
        signatures.some((sig) => sig.party === SignatureParty.CUSTOMER) ||
        Boolean(workOrder.customerSignature),
      signatures,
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
      // §12: the device round. Exceptions are what the customer and the
      // auditor read first: activity, or a device not in working order.
      devices: {
        activeAtSite,
        checked: readings.length,
        withActivity: readings.filter((r) => r.activity).length,
        missing: readings.filter((r) => r.condition === 'MISSING').length,
        damaged: readings.filter((r) => r.condition === 'DAMAGED').length,
        inaccessible: readings.filter((r) => r.condition === 'INACCESSIBLE')
          .length,
        baitReplaced: readings.filter((r) => r.baitReplaced).length,
        exceptions: readings
          .filter((r) => r.activity || r.condition !== 'OK')
          .map((r) => ({
            code: r.device.code,
            type: r.device.type,
            area: r.device.area?.name ?? null,
            condition: r.condition,
            activity: r.activity,
            pestEn: r.pestType?.nameEn ?? null,
            pestAr: r.pestType?.nameAr ?? null,
            catchCount: r.catchCount,
            baitConsumedPct: r.baitConsumedPct,
            notes: r.notes,
          })),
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

  /**
   * The contract as a document (§5 العقد): parties, period, services, scope
   * and terms in full, and the signatures on it. The customer's primary
   * contact is offered as the default customer signer.
   */
  async contractDocument(contractId: string) {
    const contract = await this.prisma.contract.findUnique({
      where: { id: contractId },
      include: {
        customer: {
          select: {
            id: true,
            code: true,
            name: true,
            taxNumber: true,
            contacts: {
              select: { name: true, role: true, isPrimary: true },
              orderBy: { isPrimary: 'desc' },
              take: 1,
            },
          },
        },
        site: { select: { id: true, name: true, city: true, address: true } },
        services: {
          include: {
            serviceType: { select: { code: true, nameEn: true, nameAr: true } },
          },
        },
        quote: { select: { id: true, reference: true } },
      },
    });
    if (!contract) return null;
    const contact = contract.customer.contacts[0] ?? null;
    return {
      id: contract.id,
      reference: contract.reference,
      status: contract.status,
      frequency: contract.frequency,
      startDate: contract.startDate,
      endDate: contract.endDate,
      visitsPerPeriod: contract.visitsPerPeriod,
      value: contract.value.toString(),
      scope: contract.scope,
      terms: contract.terms,
      customer: {
        id: contract.customer.id,
        code: contract.customer.code,
        name: contract.customer.name,
        taxNumber: contract.customer.taxNumber,
      },
      defaultSigner: contact
        ? { name: contact.name, title: contact.role }
        : null,
      site: contract.site,
      services: contract.services.map((s) => s.serviceType),
      quote: contract.quote,
      signatures: await this.signaturesOn(
        SignatureSubject.CONTRACT,
        contract.id,
      ),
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

/** What the audit log keeps of a PDF export: its shape, not its rows. */
export function summarizePdfBody(body: unknown) {
  const b = (body ?? {}) as Partial<OfficialReportPdfDto>;
  return {
    title: b.title,
    locale: b.locale,
    columns: Array.isArray(b.columns) ? b.columns.map((c) => c?.key) : [],
    rowCount: Array.isArray(b.rows) ? b.rows.length : 0,
    signaturesOf: b.signaturesOf,
  };
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly service: ReportsService,
    private readonly pdf: PdfRendererService,
    private readonly company: CompanyProfileService,
    private readonly signatures: SignaturesService,
  ) {}

  // Renders only what the caller already fetched through the permission-
  // guarded list and report endpoints, so any signed-in role may use it. The
  // footer names who generated it, and the audit log keeps a summary rather
  // than a second copy of up to 2000 rows.
  @RequirePermission('reports.pdf')
  @RateLimit(30, 60)
  @AuditBody(summarizePdfBody)
  @Post('pdf')
  @ApiOperation({ summary: 'Generate an official bilingual PDF report' })
  async officialPdf(
    @Body() dto: OfficialReportPdfDto,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) response: Response,
  ) {
    // Signatures are read here, after the reader's permission check on the
    // record, never taken from the client as images.
    const signatures = dto.signaturesOf
      ? await this.signatures.forPdf(
          dto.signaturesOf.subject,
          dto.signaturesOf.subjectId,
          user,
        )
      : [];
    const pdf = await this.pdf.render(dto, {
      generatedBy: await this.company.userName(user?.sub),
      signatures,
    });
    return pdfResponse(response, pdf, dto.title);
  }

  @RequirePermission('reports.materialConsumption')
  @Get('material-consumption')
  @ApiOperation({ summary: 'Pesticide and material usage by product (§17)' })
  materialConsumption(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.materialConsumption(from, to);
  }

  @RequirePermission('reports.siteHistory')
  @Get('site-history/:siteId')
  @ApiOperation({ summary: 'Everything recorded at one site (§17)' })
  siteHistory(@Param('siteId') siteId: string) {
    return this.service.siteHistory(siteId);
  }

  @RequirePermission('reports.complaints')
  @Get('complaints')
  @ApiOperation({ summary: 'Complaint resolution and root causes (§17)' })
  complaints(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.complaints(from, to);
  }

  // The inspection is what justifies the plan to the customer, so sales can
  // read it as well as the field roles.
  @RequirePermission('reports.inspection')
  @Get('inspection/:id')
  @ApiOperation({ summary: 'The inspection as a document (§17)' })
  inspectionReport(@Param('id') id: string) {
    return this.service.inspectionReport(id);
  }

  @RequirePermission('reports.service')
  @Get('service/:workOrderId')
  @ApiOperation({ summary: 'What was done on one visit (§17)' })
  serviceReport(@Param('workOrderId') workOrderId: string) {
    return this.service.serviceReport(workOrderId);
  }

  @RequirePermission('reports.customerHistory')
  @Get('customer-history/:customerId')
  @ApiOperation({ summary: 'Everything under one customer (§17)' })
  customerHistory(@Param('customerId') customerId: string) {
    return this.service.customerHistory(customerId);
  }

  @RequirePermission('contracts.read')
  @Get('contract/:contractId')
  @ApiOperation({
    summary: 'The contract as a document, with its signatures (§5)',
  })
  contractDocument(@Param('contractId') contractId: string) {
    return this.service.contractDocument(contractId);
  }

  @RequirePermission('reports.contractVisits')
  @Get('contract-visits/:contractId')
  @ApiOperation({ summary: 'Was the contract actually served (§17)' })
  contractVisits(@Param('contractId') contractId: string) {
    return this.service.contractVisits(contractId);
  }

  @RequirePermission('reports.activity')
  @Get('activity')
  @ApiOperation({ summary: 'Daily and monthly activity (§17)' })
  activity(@Query('from') from?: string, @Query('to') to?: string) {
    return this.service.activity(from, to);
  }

  @RequirePermission('reports.stockPosition')
  @Get('stock-position')
  @ApiOperation({ summary: 'Full stock position by product (§17)' })
  stockPosition() {
    return this.service.stockPosition();
  }
}

@Module({
  imports: [PdfModule, SignaturesModule],
  // The center's controller is listed first so /reports/center/* is matched
  // before any of the older /reports/<name>/:id routes.
  controllers: [ReportCenterController, ReportsController],
  providers: [
    ReportsService,
    ReportCenterService,
    FinanceReports,
    OperationsReports,
    ResourceReports,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
