import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  CorrectiveActionStatus,
  NonConformanceSource,
  NonConformanceStatus,
  VisitKind,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { StorageService } from '../storage/storage.service';
import { PermissionsService } from '../permissions/permissions.service';
import { paginated } from '../common/dto/pagination.dto';
import { asStringArray } from '../common/json-array';
import { accountingDate } from '../common/date-range';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { assertNcrClosable, ncrCloseBlockers } from './qa-scoring';
import type {
  ActionQueryDto,
  CloseNcrDto,
  CompleteActionDto,
  CreateActionDto,
  CreateNcrDto,
  NcrQueryDto,
  ReasonDto,
  UpdateActionDto,
  UpdateNcrDto,
  VerifyActionDto,
} from './quality-assurance.dto';

const USER = { select: { id: true, fullName: true } } as const;

const CLOSED_NCR: NonConformanceStatus[] = [
  NonConformanceStatus.CLOSED,
  NonConformanceStatus.CANCELLED,
];
const FINISHED_ACTION: CorrectiveActionStatus[] = [
  CorrectiveActionStatus.VERIFIED,
  CorrectiveActionStatus.CANCELLED,
];

const NCR_INCLUDE = {
  site: { select: { id: true, name: true } },
  owner: USER,
  raisedBy: USER,
  audit: { select: { id: true, reference: true } },
  workOrder: { select: { id: true, reference: true } },
  complaint: { select: { id: true, reference: true, subject: true } },
  incident: { select: { id: true, reference: true, kind: true } },
  // An NCR raised from a failed audit item is titled with the item's
  // prompt; the screen shows it in the reader's language from these.
  checklistItem: { select: { id: true, promptEn: true, promptAr: true } },
  _count: { select: { actions: true } },
} satisfies Prisma.NonConformanceInclude;

const ACTION_INCLUDE = {
  owner: USER,
  verifiedBy: USER,
  nonConformance: {
    select: { id: true, reference: true, title: true, status: true },
  },
  retreatmentVisit: { select: { id: true, reference: true } },
} satisfies Prisma.CorrectiveActionInclude;

type Tx = Prisma.TransactionClient;

/**
 * Where a non-conformance stands follows from its actions: none open → OPEN,
 * any not yet done → ACTION_PLANNED, all done or verified → VERIFICATION.
 * Closing and cancelling are explicit decisions and are never undone here.
 */
export function ncrStatusFor(
  actions: { status: CorrectiveActionStatus }[],
): NonConformanceStatus {
  const live = actions.filter(
    (a) => a.status !== CorrectiveActionStatus.CANCELLED,
  );
  if (!live.length) return NonConformanceStatus.OPEN;
  const settled = live.every(
    (a) =>
      a.status === CorrectiveActionStatus.DONE ||
      a.status === CorrectiveActionStatus.VERIFIED,
  );
  return settled
    ? NonConformanceStatus.VERIFICATION
    : NonConformanceStatus.ACTION_PLANNED;
}

/**
 * The non-conformance register (سجل عدم المطابقة) and its corrective and
 * preventive actions (CAPA). Action owners can hold any role, so the action
 * endpoints are open to everyone and scoped to the caller's own rows here,
 * unless they hold quality.manageNcr. The person who did an action never
 * verifies it.
 */
@Injectable()
export class NcrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly storage: StorageService,
    private readonly permissions: PermissionsService,
  ) {}

  private manages(user: JwtPayload) {
    return this.permissions.has(user, 'quality.manageNcr');
  }

  private async sync(tx: Tx, ncrId: string) {
    const ncr = await tx.nonConformance.findUnique({
      where: { id: ncrId },
      include: { actions: { select: { status: true } } },
    });
    if (!ncr || CLOSED_NCR.includes(ncr.status)) return;
    const status = ncrStatusFor(ncr.actions);
    if (status !== ncr.status) {
      await tx.nonConformance.update({
        where: { id: ncrId },
        data: { status },
      });
    }
  }

  // --- the register ----------------------------------------------------------

  async list(dto: NcrQueryDto) {
    const today = accountingDate();
    const where: Prisma.NonConformanceWhereInput = {
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.source ? { source: dto.source } : {}),
      ...(dto.severity ? { severity: dto.severity } : {}),
      ...(dto.ownerId ? { ownerId: dto.ownerId } : {}),
      ...(dto.siteId ? { siteId: dto.siteId } : {}),
      ...(dto.open === 'true' ? { status: { notIn: CLOSED_NCR } } : {}),
      ...(dto.overdue === 'true'
        ? { status: { notIn: CLOSED_NCR }, dueDate: { lt: today } }
        : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { title: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.nonConformance.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: NCR_INCLUDE,
      }),
      this.prisma.nonConformance.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const ncr = await this.prisma.nonConformance.findUnique({
      where: { id },
      include: {
        ...NCR_INCLUDE,
        closedBy: USER,
        actions: {
          orderBy: { createdAt: 'asc' },
          include: {
            owner: USER,
            verifiedBy: USER,
            retreatmentVisit: { select: { id: true, reference: true } },
          },
        },
      },
    });
    if (!ncr) throw new NotFoundException('Non-conformance not found');
    return {
      ...ncr,
      actions: await Promise.all(
        ncr.actions.map(async (a) => ({
          ...a,
          evidenceUrls: await this.storage.resolveUrls(
            asStringArray(a.evidenceUrls),
          ),
        })),
      ),
      // Why it cannot be closed yet, so the UI can say so before the click.
      closeBlockers: CLOSED_NCR.includes(ncr.status)
        ? []
        : ncrCloseBlockers(ncr, ncr.actions),
    };
  }

  private async assertActiveUser(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user?.isActive) throw new BadRequestException('No such active user');
  }

  /** The record behind the NCR must exist and agree with its source. */
  async create(dto: CreateNcrDto, user: JwtPayload) {
    let siteId = dto.siteId ?? null;
    let workOrderId = dto.workOrderId ?? null;
    switch (dto.source) {
      case NonConformanceSource.AUDIT:
        throw new BadRequestException(
          'Audit non-conformances are raised by submitting the audit',
        );
      case NonConformanceSource.COMPLAINT: {
        if (!dto.complaintId)
          throw new BadRequestException('Choose the complaint');
        const c = await this.prisma.complaint.findUnique({
          where: { id: dto.complaintId },
        });
        if (!c) throw new NotFoundException('Complaint not found');
        siteId = siteId ?? c.siteId;
        break;
      }
      case NonConformanceSource.INCIDENT: {
        if (!dto.incidentId)
          throw new BadRequestException('Choose the incident');
        const i = await this.prisma.safetyIncident.findUnique({
          where: { id: dto.incidentId },
        });
        if (!i) throw new NotFoundException('Incident not found');
        siteId = siteId ?? i.siteId;
        break;
      }
      case NonConformanceSource.WORK_ORDER_REVIEW: {
        if (!dto.workOrderId)
          throw new BadRequestException('Choose the work order');
        const wo = await this.prisma.workOrder.findUnique({
          where: { id: dto.workOrderId },
          include: { visit: { select: { siteId: true } } },
        });
        if (!wo) throw new NotFoundException('Work order not found');
        siteId = siteId ?? wo.visit.siteId;
        workOrderId = wo.id;
        break;
      }
      default:
        break;
    }
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    return this.reference.withReference('nonConformance', (reference) =>
      this.prisma.nonConformance.create({
        data: {
          reference,
          source: dto.source,
          title: dto.title,
          description: dto.description,
          severity: dto.severity,
          siteId,
          workOrderId,
          complaintId:
            dto.source === NonConformanceSource.COMPLAINT
              ? dto.complaintId
              : null,
          incidentId:
            dto.source === NonConformanceSource.INCIDENT
              ? dto.incidentId
              : null,
          ownerId: dto.ownerId ?? null,
          dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
          raisedById: user.sub,
        },
        include: NCR_INCLUDE,
      }),
    );
  }

  private async loadNcr(id: string) {
    const ncr = await this.prisma.nonConformance.findUnique({ where: { id } });
    if (!ncr) throw new NotFoundException('Non-conformance not found');
    return ncr;
  }

  /** QA edits anything; the NCR's owner may record the root cause. */
  async update(id: string, dto: UpdateNcrDto, user: JwtPayload) {
    const ncr = await this.loadNcr(id);
    if (CLOSED_NCR.includes(ncr.status)) {
      throw new BadRequestException('This non-conformance is closed');
    }
    const manages = await this.manages(user);
    if (!manages) {
      if (ncr.ownerId !== user.sub) {
        throw new ForbiddenException('Only QA or the owner can edit this');
      }
      if (
        dto.ownerId !== undefined ||
        dto.dueDate !== undefined ||
        dto.severity !== undefined
      ) {
        throw new ForbiddenException(
          'The owner records the root cause; QA sets owner, due date and severity',
        );
      }
    }
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    return this.prisma.nonConformance.update({
      where: { id },
      data: {
        ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.severity ? { severity: dto.severity } : {}),
        ...(dto.rootCause !== undefined
          ? { rootCause: dto.rootCause.trim() || null }
          : {}),
        ...(dto.rootCauseCategory
          ? { rootCauseCategory: dto.rootCauseCategory }
          : {}),
      },
      include: NCR_INCLUDE,
    });
  }

  async close(id: string, dto: CloseNcrDto, user: JwtPayload) {
    const ncr = await this.prisma.nonConformance.findUnique({
      where: { id },
      include: { actions: { select: { kind: true, status: true } } },
    });
    if (!ncr) throw new NotFoundException('Non-conformance not found');
    if (CLOSED_NCR.includes(ncr.status)) {
      throw new BadRequestException('This non-conformance is already closed');
    }
    assertNcrClosable(ncr, ncr.actions);
    return this.prisma.nonConformance.update({
      where: { id },
      data: {
        status: NonConformanceStatus.CLOSED,
        closureNote: dto.closureNote,
        closedById: user.sub,
        closedAt: new Date(),
      },
    });
  }

  /** Raised in error: it and its open actions are cancelled. */
  async cancel(id: string, dto: ReasonDto, user: JwtPayload) {
    const ncr = await this.loadNcr(id);
    if (CLOSED_NCR.includes(ncr.status)) {
      throw new BadRequestException('This non-conformance is already closed');
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.correctiveAction.updateMany({
        where: {
          nonConformanceId: id,
          status: { notIn: FINISHED_ACTION },
        },
        data: {
          status: CorrectiveActionStatus.CANCELLED,
          cancelReason: dto.reason,
        },
      });
      return tx.nonConformance.update({
        where: { id },
        data: {
          status: NonConformanceStatus.CANCELLED,
          closureNote: dto.reason,
          closedById: user.sub,
          closedAt: new Date(),
        },
      });
    });
  }

  // --- corrective and preventive actions -----------------------------------------

  async addAction(ncrId: string, dto: CreateActionDto, user: JwtPayload) {
    const ncr = await this.loadNcr(ncrId);
    if (CLOSED_NCR.includes(ncr.status)) {
      throw new BadRequestException('This non-conformance is closed');
    }
    if (ncr.ownerId !== user.sub && !(await this.manages(user))) {
      throw new ForbiddenException('Only QA or the NCR owner plans actions');
    }
    await this.assertActiveUser(dto.ownerId);
    const due = new Date(dto.dueDate);
    if (Number.isNaN(due.getTime()) || accountingDate(due) < accountingDate()) {
      throw new BadRequestException('The due date must be today or later');
    }
    if (dto.retreatmentVisitId) {
      const visit = await this.prisma.visit.findUnique({
        where: { id: dto.retreatmentVisitId },
      });
      if (
        !visit ||
        visit.kind !== VisitKind.RE_TREATMENT ||
        (ncr.siteId && visit.siteId !== ncr.siteId)
      ) {
        throw new BadRequestException(
          'Link a re-treatment visit at the same site',
        );
      }
    }
    return this.reference.withReference('correctiveAction', (reference) =>
      this.prisma.$transaction(async (tx) => {
        const action = await tx.correctiveAction.create({
          data: {
            reference,
            nonConformanceId: ncrId,
            kind: dto.kind,
            description: dto.description,
            ownerId: dto.ownerId,
            dueDate: due,
            retreatmentVisitId: dto.retreatmentVisitId ?? null,
          },
          include: ACTION_INCLUDE,
        });
        await this.sync(tx, ncrId);
        return action;
      }),
    );
  }

  async listActions(dto: ActionQueryDto, user: JwtPayload) {
    // Outside the QA field team, a caller only ever sees their own actions.
    const seeAll = await this.permissions.has(user, 'quality.raiseNcr');
    const today = accountingDate();
    const where: Prisma.CorrectiveActionWhereInput = {
      ...(!seeAll || dto.mine === 'true' ? { ownerId: user.sub } : {}),
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.open === 'true' ? { status: { notIn: FINISHED_ACTION } } : {}),
      ...(dto.overdue === 'true'
        ? {
            status: {
              in: [
                CorrectiveActionStatus.OPEN,
                CorrectiveActionStatus.IN_PROGRESS,
              ],
            },
            dueDate: { lt: today },
          }
        : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { description: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.correctiveAction.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        include: ACTION_INCLUDE,
      }),
      this.prisma.correctiveAction.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  private async loadAction(id: string) {
    const action = await this.prisma.correctiveAction.findUnique({
      where: { id },
      include: { nonConformance: true },
    });
    if (!action) throw new NotFoundException('Corrective action not found');
    if (CLOSED_NCR.includes(action.nonConformance.status)) {
      throw new BadRequestException('Its non-conformance is closed');
    }
    return action;
  }

  async updateAction(id: string, dto: UpdateActionDto) {
    const action = await this.loadAction(id);
    if (FINISHED_ACTION.includes(action.status)) {
      throw new BadRequestException('This action is finished');
    }
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    return this.prisma.correctiveAction.update({
      where: { id },
      data: {
        ...(dto.ownerId ? { ownerId: dto.ownerId } : {}),
        ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
        ...(dto.description ? { description: dto.description } : {}),
      },
      include: ACTION_INCLUDE,
    });
  }

  async start(id: string, user: JwtPayload) {
    const action = await this.loadAction(id);
    if (action.ownerId !== user.sub) {
      throw new ForbiddenException('Only the action’s owner can start it');
    }
    if (action.status !== CorrectiveActionStatus.OPEN) {
      throw new BadRequestException('Only an open action can be started');
    }
    return this.prisma.correctiveAction.update({
      where: { id },
      data: {
        status: CorrectiveActionStatus.IN_PROGRESS,
        startedAt: new Date(),
      },
      include: ACTION_INCLUDE,
    });
  }

  async complete(id: string, dto: CompleteActionDto, user: JwtPayload) {
    const action = await this.loadAction(id);
    if (action.ownerId !== user.sub && !(await this.manages(user))) {
      throw new ForbiddenException('Only the owner or QA can complete it');
    }
    if (
      action.status !== CorrectiveActionStatus.OPEN &&
      action.status !== CorrectiveActionStatus.IN_PROGRESS
    ) {
      throw new BadRequestException('This action is not open');
    }
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id },
        data: {
          status: CorrectiveActionStatus.DONE,
          startedAt: action.startedAt ?? now,
          completedAt: now,
          completionNote: dto.completionNote,
          evidenceUrls: [
            ...asStringArray(action.evidenceUrls),
            ...(dto.evidenceUrls ?? []),
          ],
        },
        include: ACTION_INCLUDE,
      });
      await this.sync(tx, action.nonConformanceId);
      return updated;
    });
  }

  /**
   * QA's check that the action worked. Rejecting sends it back to its owner
   * and counts the reopen, so "effective first time" is measurable. The
   * owner never verifies their own work.
   */
  async verify(id: string, dto: VerifyActionDto, user: JwtPayload) {
    const action = await this.loadAction(id);
    if (action.status !== CorrectiveActionStatus.DONE) {
      throw new BadRequestException('Only a completed action can be verified');
    }
    if (action.ownerId === user.sub) {
      throw new ForbiddenException('You cannot verify your own action');
    }
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id },
        data: dto.accepted
          ? {
              status: CorrectiveActionStatus.VERIFIED,
              verifiedById: user.sub,
              verifiedAt: now,
              verificationNote: dto.note,
            }
          : {
              status: CorrectiveActionStatus.IN_PROGRESS,
              completedAt: null,
              verificationNote: dto.note,
              reopenedCount: { increment: 1 },
            },
        include: ACTION_INCLUDE,
      });
      await this.sync(tx, action.nonConformanceId);
      return updated;
    });
  }

  async cancelAction(id: string, dto: ReasonDto) {
    const action = await this.loadAction(id);
    if (FINISHED_ACTION.includes(action.status)) {
      throw new BadRequestException('This action is finished');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id },
        data: {
          status: CorrectiveActionStatus.CANCELLED,
          cancelReason: dto.reason,
        },
        include: ACTION_INCLUDE,
      });
      await this.sync(tx, action.nonConformanceId);
      return updated;
    });
  }
}
