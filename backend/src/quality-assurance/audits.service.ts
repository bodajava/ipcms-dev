import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ChecklistPurpose,
  ChecklistResult,
  ComplaintStatus,
  NonConformanceSource,
  QualityAuditKind,
  QualityAuditStatus,
  RoleName,
  SeverityLevel,
  VisitKind,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { PermissionsService } from '../permissions/permissions.service';
import { paginated } from '../common/dto/pagination.dto';
import { asStringArray } from '../common/json-array';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertAllAnswered } from '../quality/checklist-answers';
import { outcomeFor, scoreAudit } from './qa-scoring';
import type {
  AuditQueryDto,
  CandidatesQueryDto,
  CreateAuditDto,
  ReasonDto,
  SubmitAuditDto,
} from './quality-assurance.dto';

const USER = { select: { id: true, fullName: true } } as const;
const AUDITED: WorkOrderStatus[] = [
  WorkOrderStatus.APPROVED,
  WorkOrderStatus.CLOSED,
];
const DAY_MS = 86_400_000;

const LIST_INCLUDE = {
  template: { select: { id: true, code: true, nameEn: true, nameAr: true } },
  site: { select: { id: true, name: true, city: true } },
  workOrder: { select: { id: true, reference: true } },
  auditor: USER,
  auditee: USER,
  _count: { select: { nonConformances: true } },
} satisfies Prisma.QualityAuditInclude;

/**
 * QA audits (تدقيق الجودة): an independent check of completed work, scored
 * against a weighted QA checklist. The auditor is never the technician who
 * did the job or the supervisor who signed it off (senior management may
 * override), and a completed audit is immutable: its pass mark was copied
 * from the template when it was planned, and the template's items lock once
 * any audit has answered them.
 */
@Injectable()
export class AuditsService {
  private readonly logger = new Logger(AuditsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
    private readonly permissions: PermissionsService,
  ) {}

  private manages(user: JwtPayload) {
    return this.permissions.has(user, 'quality.manageAudits');
  }

  async list(dto: AuditQueryDto, user: JwtPayload) {
    const where: Prisma.QualityAuditWhereInput = {
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.kind ? { kind: dto.kind } : {}),
      ...(dto.auditorId ? { auditorId: dto.auditorId } : {}),
      ...(dto.auditeeId ? { auditeeId: dto.auditeeId } : {}),
      ...(dto.mine === 'true' ? { auditorId: user.sub } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { site: { is: { name: { contains: dto.q } } } },
              { workOrder: { is: { reference: { contains: dto.q } } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.qualityAudit.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }],
        include: LIST_INCLUDE,
      }),
      this.prisma.qualityAudit.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const audit = await this.prisma.qualityAudit.findUnique({
      where: { id },
      include: {
        ...LIST_INCLUDE,
        template: {
          include: { items: { orderBy: { order: 'asc' } } },
        },
        branch: { select: { id: true, nameAr: true, nameEn: true } },
        answers: { include: { item: true } },
        nonConformances: {
          select: {
            id: true,
            reference: true,
            title: true,
            status: true,
            severity: true,
            checklistItem: { select: { promptEn: true, promptAr: true } },
          },
        },
      },
    });
    if (!audit) throw new NotFoundException('Audit not found');
    return {
      ...audit,
      photoUrls: await this.storage.resolveUrls(asStringArray(audit.photoUrls)),
      answers: await Promise.all(
        audit.answers
          .sort((a, b) => a.item.order - b.item.order)
          .map(async (a) => ({
            ...a,
            photoUrls: await this.storage.resolveUrls(
              asStringArray(a.photoUrls),
            ),
          })),
      ),
    };
  }

  /**
   * Completed jobs that no audit has covered yet, riskiest first:
   * re-treatments, then jobs with high or critical findings, then sites with
   * open complaints, then technicians audited least in the last 90 days.
   * Risk-based sampling, rather than auditing whoever is easiest to reach.
   */
  async candidates(dto: CandidatesQueryDto) {
    const days = dto.days ?? 14;
    const limit = dto.limit ?? 20;
    const since = new Date(Date.now() - days * DAY_MS);
    const orders = await this.prisma.workOrder.findMany({
      where: {
        status: { in: AUDITED },
        completedAt: { gte: since },
        qualityAudits: { none: {} },
      },
      orderBy: { completedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        reference: true,
        completedAt: true,
        reviewedById: true,
        visit: {
          select: {
            kind: true,
            siteId: true,
            technicianId: true,
            technician: USER,
            site: { select: { id: true, name: true, city: true } },
          },
        },
        observations: {
          where: {
            severity: { in: [SeverityLevel.HIGH, SeverityLevel.CRITICAL] },
          },
          select: { id: true },
        },
      },
    });
    const siteIds = [...new Set(orders.map((o) => o.visit.siteId))];
    const techIds = [
      ...new Set(orders.map((o) => o.visit.technicianId).filter(Boolean)),
    ] as string[];
    const [complaints, audited] = await Promise.all([
      siteIds.length
        ? this.prisma.complaint.groupBy({
            by: ['siteId'],
            where: {
              siteId: { in: siteIds },
              status: {
                notIn: [ComplaintStatus.RESOLVED, ComplaintStatus.CLOSED],
              },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      techIds.length
        ? this.prisma.qualityAudit.groupBy({
            by: ['auditeeId'],
            where: {
              auditeeId: { in: techIds },
              createdAt: { gte: new Date(Date.now() - 90 * DAY_MS) },
              status: { not: QualityAuditStatus.CANCELLED },
            },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);
    const openComplaints = new Map(
      complaints.map((c) => [c.siteId, c._count._all]),
    );
    const auditsOf = new Map(audited.map((a) => [a.auditeeId, a._count._all]));
    return orders
      .map((o) => {
        const retreatment = o.visit.kind === VisitKind.RE_TREATMENT;
        const severeFindings = o.observations.length;
        const complaintsOpen = openComplaints.get(o.visit.siteId) ?? 0;
        const technicianAudits = o.visit.technicianId
          ? (auditsOf.get(o.visit.technicianId) ?? 0)
          : 0;
        const reasons = [
          ...(retreatment ? ['RETREATMENT'] : []),
          ...(severeFindings ? ['SEVERE_FINDINGS'] : []),
          ...(complaintsOpen ? ['OPEN_COMPLAINTS'] : []),
          ...(technicianAudits === 0 ? ['NEVER_AUDITED'] : []),
        ];
        return {
          workOrderId: o.id,
          reference: o.reference,
          completedAt: o.completedAt,
          site: o.visit.site,
          technician: o.visit.technician,
          retreatment,
          severeFindings,
          openComplaints: complaintsOpen,
          technicianAudits90d: technicianAudits,
          reasons,
          risk:
            (retreatment ? 1000 : 0) +
            Math.min(severeFindings, 9) * 100 +
            Math.min(complaintsOpen, 9) * 10 +
            Math.max(0, 9 - technicianAudits),
        };
      })
      .sort((a, b) => b.risk - a.risk)
      .slice(0, limit);
  }

  async create(dto: CreateAuditDto, user: JwtPayload) {
    const template = await this.prisma.checklistTemplate.findUnique({
      where: { id: dto.templateId },
    });
    if (!template || !template.isActive) {
      throw new BadRequestException('Choose an active checklist');
    }
    if (template.purpose !== ChecklistPurpose.QA_AUDIT) {
      throw new BadRequestException('Audits use a QA audit checklist');
    }
    const scheduledAt = new Date(dto.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime()))
      throw new BadRequestException('Invalid date');

    const manages = await this.manages(user);
    const auditorId = dto.auditorId ?? user.sub;
    if (auditorId !== user.sub && !manages) {
      throw new ForbiddenException(
        'Only a quality manager plans audits for someone else',
      );
    }

    let siteId = dto.siteId ?? null;
    let branchId = dto.branchId ?? null;
    let auditeeId = dto.auditeeId ?? null;
    let reviewerId: string | null = null;
    if (dto.kind === QualityAuditKind.WORK_ORDER) {
      if (!dto.workOrderId)
        throw new BadRequestException('Choose the job to audit');
      const wo = await this.prisma.workOrder.findUnique({
        where: { id: dto.workOrderId },
        include: { visit: { include: { site: true } } },
      });
      if (!wo) throw new NotFoundException('Work order not found');
      if (!AUDITED.includes(wo.status)) {
        throw new BadRequestException(
          'Only a job that has been reviewed and approved can be audited',
        );
      }
      siteId = wo.visit.siteId;
      branchId = wo.visit.site.branchId;
      auditeeId = wo.visit.technicianId;
      reviewerId = wo.reviewedById;
    } else if (dto.kind === QualityAuditKind.SITE) {
      if (!siteId) throw new BadRequestException('Choose the site to audit');
      const site = await this.prisma.site.findUnique({ where: { id: siteId } });
      if (!site) throw new NotFoundException('Site not found');
      branchId = branchId ?? site.branchId;
    }

    // Independence: nobody audits their own work or their own sign-off.
    if (
      (auditorId === auditeeId || auditorId === reviewerId) &&
      user.role !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new BadRequestException(
        'The auditor must be independent of the work: not the technician and not its reviewer',
      );
    }
    if (auditorId !== user.sub) {
      const auditor = await this.prisma.user.findUnique({
        where: { id: auditorId },
        include: { role: true },
      });
      if (!auditor?.isActive)
        throw new BadRequestException('No such active user');
      const may = await this.permissions.has(
        { sub: auditor.id, role: auditor.role.name },
        'quality.audit',
      );
      if (!may) throw new BadRequestException('That person cannot audit');
    }

    return this.reference.withReference('qualityAudit', (reference) =>
      this.prisma.qualityAudit.create({
        data: {
          reference,
          kind: dto.kind,
          templateId: template.id,
          workOrderId:
            dto.kind === QualityAuditKind.WORK_ORDER ? dto.workOrderId : null,
          siteId,
          branchId,
          auditorId,
          auditeeId,
          scheduledAt,
          passMark: template.passMark,
        },
        include: LIST_INCLUDE,
      }),
    );
  }

  private async loadForWork(id: string, user: JwtPayload) {
    const audit = await this.prisma.qualityAudit.findUnique({
      where: { id },
      include: { template: { include: { items: true } } },
    });
    if (!audit) throw new NotFoundException('Audit not found');
    if (audit.auditorId !== user.sub && !(await this.manages(user))) {
      throw new ForbiddenException('Only the assigned auditor can do this');
    }
    return audit;
  }

  async start(id: string, user: JwtPayload) {
    const audit = await this.loadForWork(id, user);
    if (audit.status !== QualityAuditStatus.PLANNED) {
      throw new BadRequestException('Only a planned audit can be started');
    }
    return this.prisma.qualityAudit.update({
      where: { id },
      data: { status: QualityAuditStatus.IN_PROGRESS, startedAt: new Date() },
    });
  }

  /**
   * Records the answers and grades the audit in one transaction, then
   * raises a non-conformance for every critical failure and for any other
   * failure the auditor flagged. NCRs are created one by one after the
   * commit: their references are counted per year, and allocating several
   * inside one transaction would give them all the same number.
   */
  async submit(id: string, dto: SubmitAuditDto, user: JwtPayload) {
    const audit = await this.loadForWork(id, user);
    if (
      audit.status !== QualityAuditStatus.PLANNED &&
      audit.status !== QualityAuditStatus.IN_PROGRESS
    ) {
      throw new BadRequestException(
        'This audit is closed; its results cannot change',
      );
    }
    const items = audit.template.items;
    assertAllAnswered(items, dto.answers);
    const { score, criticalFailures, failures } = scoreAudit(
      items,
      dto.answers,
    );
    const outcome = outcomeFor(
      score,
      audit.passMark,
      criticalFailures,
      failures,
    );
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.qualityAudit.updateMany({
        where: {
          id,
          status: {
            in: [QualityAuditStatus.PLANNED, QualityAuditStatus.IN_PROGRESS],
          },
        },
        data: {
          status: QualityAuditStatus.COMPLETED,
          startedAt: audit.startedAt ?? now,
          completedAt: now,
          scorePercent: new Prisma.Decimal(score),
          outcome,
          criticalFailures,
          summary: dto.summary ?? null,
          customerRating: dto.customerRating ?? null,
          photoUrls: dto.photoUrls ?? [],
        },
      });
      if (flipped.count === 0) {
        throw new BadRequestException('This audit was just submitted');
      }
      await tx.qualityAuditAnswer.createMany({
        data: dto.answers.map((a) => ({
          auditId: id,
          itemId: a.itemId,
          result: a.result,
          note: a.note ?? null,
          photoUrls: a.photoUrls ?? [],
        })),
      });
      return tx.qualityAudit.findUnique({ where: { id } });
    });

    const byId = new Map(items.map((i) => [i.id, i]));
    const toRaise = dto.answers.filter((a) => {
      if (a.result !== ChecklistResult.FAIL) return false;
      return byId.get(a.itemId)?.isCritical || a.raiseNcr;
    });
    const raisedNcrs: { id: string; reference: string }[] = [];
    for (const a of toRaise) {
      const item = byId.get(a.itemId)!;
      try {
        const ncr = await this.reference.withReference(
          'nonConformance',
          (reference) =>
            this.prisma.nonConformance.create({
              data: {
                reference,
                source: NonConformanceSource.AUDIT,
                severity: item.isCritical
                  ? SeverityLevel.HIGH
                  : SeverityLevel.MEDIUM,
                title: item.promptEn.slice(0, 191),
                description:
                  [
                    `${audit.reference}: ${item.promptEn} / ${item.promptAr}`,
                    a.note,
                  ]
                    .filter(Boolean)
                    .join('\n\n') || item.promptEn,
                auditId: id,
                checklistItemId: item.id,
                workOrderId: audit.workOrderId,
                siteId: audit.siteId,
                raisedById: user.sub,
              },
              select: { id: true, reference: true },
            }),
        );
        raisedNcrs.push(ncr);
      } catch (err) {
        // The audit itself is recorded; a missing NCR can be raised by hand.
        this.logger.error(
          `Could not raise an NCR for ${audit.reference}`,
          err as Error,
        );
      }
    }

    return {
      audit: updated,
      score,
      outcome,
      criticalFailures,
      raisedNcrs,
    };
  }

  async cancel(id: string, dto: ReasonDto) {
    const audit = await this.prisma.qualityAudit.findUnique({ where: { id } });
    if (!audit) throw new NotFoundException('Audit not found');
    if (
      audit.status === QualityAuditStatus.COMPLETED ||
      audit.status === QualityAuditStatus.CANCELLED
    ) {
      throw new BadRequestException('This audit is already closed');
    }
    return this.prisma.qualityAudit.update({
      where: { id },
      data: {
        status: QualityAuditStatus.CANCELLED,
        cancelReason: dto.reason,
      },
    });
  }
}
