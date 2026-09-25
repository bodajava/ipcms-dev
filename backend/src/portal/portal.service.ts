import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ComplaintChannel,
  ComplaintStatus,
  ContractStatus,
  InterventionOwner,
  InvoiceStatus,
  NotificationKind,
  SeverityLevel,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { asStringArray } from '../common/json-array';
import { NotificationsService } from '../notifications/notifications.module';
import { PermissionsService } from '../permissions/permissions.service';
import { paginated, type PaginationDto } from '../common/dto/pagination.dto';
import type { JwtPayload } from '../auth/jwt-payload.interface';

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;

/**
 * Work the customer may see: reviewed and approved (or closed). Work still
 * awaiting review, or sent back, never reaches the customer (§15).
 */
export const RELEASED_WORK: WorkOrderStatus[] = [
  WorkOrderStatus.APPROVED,
  WorkOrderStatus.CLOSED,
];
/** Invoices the customer has actually been sent. */
export const SENT_INVOICES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.PAID,
  InvoiceStatus.OVERDUE,
];
const OPEN_INVOICE: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIALLY_PAID,
  InvoiceStatus.OVERDUE,
];
const RESOLVED_COMPLAINT: ComplaintStatus[] = [
  ComplaintStatus.RESOLVED,
  ComplaintStatus.CLOSED,
];

export interface PortalScope {
  userId: string;
  customerId: string;
}

export interface NewPortalComplaint {
  subject: string;
  description: string;
  siteId?: string;
  severity?: SeverityLevel;
}

/**
 * The customer portal (بوابة العملاء): a customer's own sites, contracts,
 * visits, service reports, invoices and complaints.
 *
 * Tenant isolation is the whole design. The customer comes from the user row
 * on every request, never from the token or the request, so unlinking or
 * deactivating takes effect at once. Every query is constrained by that
 * customer, and a record by id is fetched with the customer in the `where`,
 * so another customer's record is simply not found — the same 404 as one
 * that does not exist, which reveals nothing. Payloads leave out what is
 * internal: technicians' contact details, review notes and reviewers,
 * checklists, root causes, assignees, costs.
 */
@Injectable()
export class PortalService {
  private readonly logger = new Logger(PortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly permissions: PermissionsService,
  ) {}

  async scope(user: JwtPayload): Promise<PortalScope> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: {
        isActive: true,
        customerId: true,
        customer: { select: { isActive: true } },
      },
    });
    if (!row?.isActive || !row.customerId || !row.customer?.isActive) {
      throw new ForbiddenException('This portal account is not active');
    }
    return { userId: user.sub, customerId: row.customerId };
  }

  async summary(s: PortalScope) {
    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * DAY_MS);
    const ago90 = new Date(now.getTime() - 90 * DAY_MS);
    const onSite = { site: { customerId: s.customerId } };
    const [
      customer,
      activeSites,
      activeContracts,
      nextVisit,
      upcoming30,
      completed90,
      openComplaints,
      openInvoices,
      recentReports,
      actionItems,
    ] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: s.customerId },
        select: { code: true, name: true },
      }),
      this.prisma.site.count({
        where: { customerId: s.customerId, isActive: true },
      }),
      this.prisma.contract.count({
        where: { customerId: s.customerId, status: ContractStatus.ACTIVE },
      }),
      this.prisma.visit.findFirst({
        where: {
          ...onSite,
          scheduledAt: { gte: now },
          status: VisitStatus.SCHEDULED,
        },
        orderBy: { scheduledAt: 'asc' },
        select: {
          reference: true,
          scheduledAt: true,
          site: { select: { name: true } },
          serviceType: { select: { nameAr: true, nameEn: true } },
        },
      }),
      this.prisma.visit.count({
        where: {
          ...onSite,
          scheduledAt: { gte: now, lte: in30 },
          status: VisitStatus.SCHEDULED,
        },
      }),
      this.prisma.visit.count({
        where: {
          ...onSite,
          status: VisitStatus.COMPLETED,
          scheduledAt: { gte: ago90, lte: now },
        },
      }),
      this.prisma.complaint.count({
        where: {
          customerId: s.customerId,
          status: { notIn: RESOLVED_COMPLAINT },
        },
      }),
      this.prisma.invoice.findMany({
        where: { customerId: s.customerId, status: { in: OPEN_INVOICE } },
        select: { total: true, amountPaid: true, dueDate: true },
      }),
      this.prisma.workOrder.findMany({
        where: { visit: onSite, status: { in: RELEASED_WORK } },
        orderBy: { completedAt: 'desc' },
        take: 3,
        select: {
          id: true,
          reference: true,
          completedAt: true,
          visit: { select: { site: { select: { name: true } } } },
        },
      }),
      this.prisma.treatmentPlanItem.count({
        where: {
          owner: InterventionOwner.CUSTOMER,
          plan: {
            agreedAt: { not: null },
            inspection: { customerId: s.customerId },
          },
        },
      }),
    ]);

    let outstanding = ZERO;
    let overdue = ZERO;
    for (const i of openInvoices) {
      const open = i.total.sub(i.amountPaid);
      outstanding = outstanding.add(open);
      if (i.dueDate < now) overdue = overdue.add(open);
    }
    return {
      customer,
      activeSites,
      activeContracts,
      nextVisit,
      upcomingVisits30d: upcoming30,
      completedVisits90d: completed90,
      openComplaints,
      outstandingAmount: outstanding.toString(),
      overdueAmount: overdue.toString(),
      recentServiceReports: recentReports.map((w) => ({
        workOrderId: w.id,
        reference: w.reference,
        completedAt: w.completedAt,
        site: w.visit.site.name,
      })),
      actionItems,
    };
  }

  async sites(s: PortalScope) {
    const now = new Date();
    const sites = await this.prisma.site.findMany({
      where: { customerId: s.customerId, isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        _count: {
          select: { contracts: { where: { status: ContractStatus.ACTIVE } } },
        },
      },
    });
    const ids = sites.map((x) => x.id);
    const [last, next] = await Promise.all([
      this.prisma.visit.groupBy({
        by: ['siteId'],
        where: { siteId: { in: ids }, status: VisitStatus.COMPLETED },
        _max: { scheduledAt: true },
      }),
      this.prisma.visit.groupBy({
        by: ['siteId'],
        where: {
          siteId: { in: ids },
          status: VisitStatus.SCHEDULED,
          scheduledAt: { gte: now },
        },
        _min: { scheduledAt: true },
      }),
    ]);
    const lastBy = new Map(last.map((r) => [r.siteId, r._max.scheduledAt]));
    const nextBy = new Map(next.map((r) => [r.siteId, r._min.scheduledAt]));
    return sites.map((x) => ({
      id: x.id,
      name: x.name,
      address: x.address,
      city: x.city,
      activeContracts: x._count.contracts,
      lastVisitAt: lastBy.get(x.id) ?? null,
      nextVisitAt: nextBy.get(x.id) ?? null,
    }));
  }

  async contracts(s: PortalScope) {
    const contracts = await this.prisma.contract.findMany({
      where: {
        customerId: s.customerId,
        status: { notIn: [ContractStatus.DRAFT] },
      },
      orderBy: { endDate: 'desc' },
      select: {
        id: true,
        reference: true,
        status: true,
        frequency: true,
        visitsPerPeriod: true,
        startDate: true,
        endDate: true,
        value: true,
        site: { select: { name: true } },
        services: {
          select: {
            serviceType: { select: { nameAr: true, nameEn: true } },
          },
        },
      },
    });
    const counts = await this.prisma.visit.groupBy({
      by: ['contractId', 'status'],
      where: { contractId: { in: contracts.map((c) => c.id) } },
      _count: { _all: true },
    });
    return contracts.map((c) => {
      const n = (status: VisitStatus) =>
        counts.find((r) => r.contractId === c.id && r.status === status)?._count
          ._all ?? 0;
      return {
        ...c,
        value: c.value.toString(),
        services: c.services.map((x) => x.serviceType),
        visits: {
          scheduled: n(VisitStatus.SCHEDULED),
          completed: n(VisitStatus.COMPLETED),
          missed: n(VisitStatus.MISSED),
        },
      };
    });
  }

  async visits(
    s: PortalScope,
    dto: PaginationDto,
    when: 'upcoming' | 'past',
    siteId?: string,
  ) {
    const now = new Date();
    const where: Prisma.VisitWhereInput = {
      site: { customerId: s.customerId },
      ...(siteId ? { siteId } : {}),
      ...(when === 'upcoming'
        ? {
            scheduledAt: { gte: now },
            status: { in: [VisitStatus.SCHEDULED, VisitStatus.IN_PROGRESS] },
          }
        : {
            OR: [
              { scheduledAt: { lt: now } },
              {
                status: {
                  in: [
                    VisitStatus.COMPLETED,
                    VisitStatus.MISSED,
                    VisitStatus.CANCELLED,
                  ],
                },
              },
            ],
          }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.visit.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { scheduledAt: when === 'upcoming' ? 'asc' : 'desc' },
        select: {
          id: true,
          reference: true,
          status: true,
          kind: true,
          scheduledAt: true,
          site: { select: { id: true, name: true } },
          serviceType: { select: { nameAr: true, nameEn: true } },
          technician: { select: { fullName: true } },
          workOrder: {
            select: { id: true, status: true, completedAt: true },
          },
        },
      }),
      this.prisma.visit.count({ where }),
    ]);
    return paginated(
      rows.map(({ workOrder, ...v }) => ({
        ...v,
        // The report link appears only once the work was reviewed.
        serviceReport:
          workOrder && RELEASED_WORK.includes(workOrder.status)
            ? { workOrderId: workOrder.id, completedAt: workOrder.completedAt }
            : null,
      })),
      total,
      dto,
    );
  }

  async serviceReport(s: PortalScope, workOrderId: string) {
    const wo = await this.prisma.workOrder.findFirst({
      where: {
        id: workOrderId,
        status: { in: RELEASED_WORK },
        visit: { site: { customerId: s.customerId } },
      },
      select: {
        id: true,
        reference: true,
        startedAt: true,
        completedAt: true,
        treatmentNotes: true,
        postServiceAdvice: true,
        photoUrls: true,
        visit: {
          select: {
            reference: true,
            scheduledAt: true,
            kind: true,
            site: { select: { name: true, address: true, city: true } },
            serviceType: { select: { nameAr: true, nameEn: true } },
            technician: { select: { fullName: true } },
          },
        },
        observations: {
          select: {
            severity: true,
            locationNote: true,
            pestType: { select: { nameAr: true, nameEn: true } },
          },
        },
        materials: {
          select: {
            quantity: true,
            dosageNote: true,
            batch: {
              select: {
                batchNo: true,
                expiryDate: true,
                product: {
                  select: {
                    nameAr: true,
                    nameEn: true,
                    unit: true,
                    activeIngredient: true,
                    registrationNo: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!wo) throw new NotFoundException('Service report not found');
    const photos = await this.storage.resolveUrls(asStringArray(wo.photoUrls));
    return {
      ...wo,
      photoUrls: undefined,
      photos,
      materials: wo.materials.map((m) => ({
        ...m,
        quantity: m.quantity.toString(),
      })),
    };
  }

  async invoices(s: PortalScope, dto: PaginationDto, status?: string) {
    const statuses = SENT_INVOICES.includes(status as InvoiceStatus)
      ? [status as InvoiceStatus]
      : SENT_INVOICES;
    const where: Prisma.InvoiceWhereInput = {
      customerId: s.customerId,
      status: { in: statuses },
    };
    const now = new Date();
    const [rows, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { issueDate: 'desc' },
        select: {
          id: true,
          reference: true,
          status: true,
          issueDate: true,
          dueDate: true,
          total: true,
          amountPaid: true,
        },
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return paginated(
      rows.map((i) => ({
        ...i,
        total: i.total.toString(),
        amountPaid: i.amountPaid.toString(),
        balance: i.total.sub(i.amountPaid).toString(),
        overdue: OPEN_INVOICE.includes(i.status) && i.dueDate < now,
      })),
      total,
      dto,
    );
  }

  /** One invoice with its lines and payments, or 404 if not this customer's. */
  async invoice(s: PortalScope, id: string) {
    const inv = await this.prisma.invoice.findFirst({
      where: {
        id,
        customerId: s.customerId,
        status: { in: SENT_INVOICES },
      },
      select: {
        id: true,
        reference: true,
        status: true,
        issueDate: true,
        dueDate: true,
        subtotal: true,
        taxRate: true,
        taxTotal: true,
        total: true,
        amountPaid: true,
        cancelReason: true,
        customer: { select: { name: true, taxNumber: true } },
        contract: { select: { reference: true } },
        lines: {
          select: {
            description: true,
            quantity: true,
            unitPrice: true,
            lineTotal: true,
          },
        },
        payments: {
          where: { reversedAt: null },
          orderBy: { paidAt: 'asc' },
          select: {
            paidAt: true,
            method: true,
            amount: true,
            reference: true,
            reversedAt: true,
          },
        },
      },
    });
    if (!inv) throw new NotFoundException('Invoice not found');
    return inv;
  }

  async complaints(s: PortalScope, dto: PaginationDto) {
    const where = { customerId: s.customerId };
    const [rows, total] = await Promise.all([
      this.prisma.complaint.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          reference: true,
          subject: true,
          status: true,
          severity: true,
          channel: true,
          createdAt: true,
          resolvedAt: true,
          correctiveAction: true,
          site: { select: { name: true } },
        },
      }),
      this.prisma.complaint.count({ where }),
    ]);
    return paginated(
      rows.map(({ correctiveAction, ...c }) => ({
        ...c,
        // What was done is shared once it is done; the investigation is not.
        correctiveAction: RESOLVED_COMPLAINT.includes(c.status)
          ? correctiveAction
          : null,
      })),
      total,
      dto,
    );
  }

  async raiseComplaint(s: PortalScope, dto: NewPortalComplaint) {
    let siteBranchId: string | null = null;
    if (dto.siteId) {
      const site = await this.prisma.site.findFirst({
        where: { id: dto.siteId, customerId: s.customerId },
        select: { id: true, branchId: true },
      });
      if (!site) throw new NotFoundException('Site not found');
      siteBranchId = site.branchId;
    }
    const created = await this.reference.withReference(
      'complaint',
      (reference) =>
        this.prisma.complaint.create({
          data: {
            reference,
            customerId: s.customerId,
            siteId: dto.siteId ?? null,
            subject: dto.subject,
            description: dto.description,
            severity: dto.severity ?? SeverityLevel.MEDIUM,
            channel: ComplaintChannel.PORTAL,
            raisedById: s.userId,
          },
          select: {
            id: true,
            reference: true,
            subject: true,
            status: true,
            severity: true,
            createdAt: true,
            customer: { select: { name: true } },
          },
        }),
    );
    // Nobody watches a queue: tell whoever handles complaints. A failed
    // notification must not fail the customer's complaint, which is saved.
    void this.notifyHandlers(created, siteBranchId).catch((err: Error) =>
      this.logger.warn(`Portal complaint notification failed: ${err.message}`),
    );
    return {
      id: created.id,
      reference: created.reference,
      subject: created.subject,
      status: created.status,
      severity: created.severity,
      createdAt: created.createdAt,
    };
  }

  /**
   * The staff who work complaints (complaints.write), limited to the site's
   * branch for anyone tied to a branch, get a bell notification.
   */
  private async notifyHandlers(
    c: {
      id: string;
      reference: string;
      subject: string;
      severity: SeverityLevel;
      customer: { name: string };
    },
    branchId: string | null,
  ) {
    const holders = await this.permissions.holders('complaints.write');
    const to = holders
      .filter((h) => !branchId || !h.branchId || h.branchId === branchId)
      .map((h) => h.id);
    await this.notifications.notify(to, {
      kind: NotificationKind.PORTAL_COMPLAINT,
      params: {
        reference: c.reference,
        customer: c.customer.name,
        subject: c.subject.slice(0, 120),
        severity: c.severity,
      },
      href: '/complaints',
    });
  }

  /** What the agreed treatment plans ask the customer to do (IPM). */
  async actionItems(s: PortalScope) {
    const items = await this.prisma.treatmentPlanItem.findMany({
      where: {
        owner: InterventionOwner.CUSTOMER,
        plan: {
          agreedAt: { not: null },
          inspection: { customerId: s.customerId },
        },
      },
      orderBy: [{ planId: 'asc' }, { order: 'asc' }],
      select: {
        id: true,
        kind: true,
        description: true,
        frequency: true,
        pestType: { select: { nameAr: true, nameEn: true } },
        plan: {
          select: {
            reference: true,
            agreedAt: true,
            inspection: { select: { site: { select: { name: true } } } },
          },
        },
      },
    });
    return items.map(({ plan, ...i }) => ({
      ...i,
      planReference: plan.reference,
      agreedAt: plan.agreedAt,
      site: plan.inspection.site.name,
    }));
  }
}
