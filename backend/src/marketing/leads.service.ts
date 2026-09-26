import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  CampaignStatus,
  LeadSource,
  LeadStatus,
  MarketingActivityKind,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { paginated } from '../common/dto/pagination.dto';
import { PermissionsService } from '../permissions/permissions.service';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { accountingDate, addDays } from '../common/date-range';
import {
  CONTACT_KINDS,
  LEAD_TRANSITIONS,
  OPEN_LEAD_STATUSES,
  normalizePhone,
  stageStamps,
} from './lead-rules';
import { activityData, assertActivity } from './campaigns.service';
import type {
  AssignLeadDto,
  ChangeLeadStatusDto,
  ConvertLeadDto,
  CreateLeadDto,
  LeadQueryDto,
  LogActivityDto,
  UpdateLeadDto,
} from './marketing.dto';

const USER = { select: { id: true, fullName: true } } as const;

const LIST_INCLUDE = {
  assignedTo: USER,
  campaign: { select: { id: true, reference: true, name: true } },
  ad: { select: { id: true, name: true } },
  customer: { select: { id: true, code: true, name: true } },
} satisfies Prisma.LeadInclude;

type LeadRow = { id: string; assignedToId: string | null };

/**
 * The lead pipeline (العملاء المحتملون).
 *
 * Everyone with leads.read sees every lead, so the team spots duplicates.
 * Working one — editing it, moving it, logging a call, converting it — is
 * limited to its assignee (or anyone, while it is unassigned) unless the
 * caller holds leads.manageAll. That rule lives here, not in the guard,
 * because it depends on the row.
 */
@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly permissions: PermissionsService,
  ) {}

  private manageAll(user: JwtPayload) {
    return this.permissions.has(user, 'leads.manageAll');
  }

  async assertCanModify(lead: LeadRow, user: JwtPayload) {
    if (!lead.assignedToId || lead.assignedToId === user.sub) return;
    if (await this.manageAll(user)) return;
    throw new ForbiddenException(
      'This lead is assigned to someone else; ask them or a manager',
    );
  }

  private async load(id: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }

  private where(dto: LeadQueryDto, user: JwtPayload): Prisma.LeadWhereInput {
    const and: Prisma.LeadWhereInput[] = [];
    if (dto.status) and.push({ status: dto.status });
    if (dto.source) and.push({ source: dto.source });
    if (dto.campaignId) and.push({ campaignId: dto.campaignId });
    if (dto.assignedToId) and.push({ assignedToId: dto.assignedToId });
    if (dto.mine === 'true') and.push({ assignedToId: user.sub });
    if (dto.due) {
      const today = accountingDate();
      const tomorrow = addDays(today, 1);
      and.push({
        status: { in: OPEN_LEAD_STATUSES },
        nextFollowUpAt:
          dto.due === 'overdue' ? { lt: today } : { gte: today, lt: tomorrow },
      });
    }
    const q = dto.q?.trim();
    if (q) {
      const digits = normalizePhone(q);
      and.push({
        OR: [
          { reference: { contains: q } },
          { contactName: { contains: q } },
          { companyName: { contains: q } },
          ...(digits.length >= 4
            ? [{ phoneNormalized: { contains: digits } }]
            : []),
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  async list(dto: LeadQueryDto, user: JwtPayload) {
    const where = this.where(dto, user);
    const [items, total] = await Promise.all([
      this.prisma.lead.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: dto.due
          ? [{ nextFollowUpAt: 'asc' }]
          : [{ createdAt: 'desc' }],
        include: LIST_INCLUDE,
      }),
      this.prisma.lead.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  /** Count per status, for the pipeline's filter chips. */
  async pipeline(user: JwtPayload, mine?: string, campaignId?: string) {
    const rows = await this.prisma.lead.groupBy({
      by: ['status'],
      where: {
        ...(mine === 'true' ? { assignedToId: user.sub } : {}),
        ...(campaignId ? { campaignId } : {}),
      },
      _count: { _all: true },
    });
    const counts = Object.fromEntries(
      Object.values(LeadStatus).map((s) => [
        s,
        rows.find((r) => r.status === s)?._count._all ?? 0,
      ]),
    ) as Record<LeadStatus, number>;
    const today = accountingDate();
    const [overdue, dueToday] = await Promise.all([
      this.prisma.lead.count({
        where: {
          status: { in: OPEN_LEAD_STATUSES },
          nextFollowUpAt: { lt: today },
          ...(mine === 'true' ? { assignedToId: user.sub } : {}),
        },
      }),
      this.prisma.lead.count({
        where: {
          status: { in: OPEN_LEAD_STATUSES },
          nextFollowUpAt: { gte: today, lt: addDays(today, 1) },
          ...(mine === 'true' ? { assignedToId: user.sub } : {}),
        },
      }),
    ]);
    return {
      counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      overdue,
      dueToday,
    };
  }

  /**
   * Leads and customers that share the phone's last 10 digits. A warning for
   * the form, never a block: two people can share an office line.
   */
  async duplicates(phone: string, excludeId?: string) {
    const digits = normalizePhone(phone);
    if (digits.length < 7) return { leads: [], customers: [] };
    const [leads, contacts] = await Promise.all([
      this.prisma.lead.findMany({
        where: {
          phoneNormalized: digits,
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        take: 10,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          reference: true,
          contactName: true,
          status: true,
          assignedTo: USER,
        },
      }),
      // CustomerContact.phone is free text; match on its tail.
      this.prisma.customerContact.findMany({
        where: { phone: { endsWith: digits.slice(-7) } },
        take: 20,
        select: {
          phone: true,
          customer: { select: { id: true, code: true, name: true } },
        },
      }),
    ]);
    const customers = new Map<
      string,
      { id: string; code: string; name: string }
    >();
    for (const c of contacts) {
      if (normalizePhone(c.phone) === digits)
        customers.set(c.customer.id, c.customer);
    }
    return { leads, customers: [...customers.values()] };
  }

  async findOne(id: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: {
        ...LIST_INCLUDE,
        createdBy: USER,
        branch: { select: { id: true, nameAr: true, nameEn: true } },
        activities: {
          orderBy: { occurredAt: 'desc' },
          take: 100,
          include: { user: USER },
        },
        quotes: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            reference: true,
            status: true,
            total: true,
            createdAt: true,
          },
        },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
  }

  /** Campaign and ad must agree, and a closed campaign takes no new leads. */
  private async resolveAttribution(
    source: LeadSource,
    campaignId?: string | null,
    adId?: string | null,
  ) {
    let campaign = campaignId ?? null;
    if (adId) {
      const ad = await this.prisma.marketingAd.findUnique({
        where: { id: adId },
      });
      if (!ad) throw new NotFoundException('Ad not found');
      if (campaign && campaign !== ad.campaignId) {
        throw new BadRequestException(
          'That ad belongs to a different campaign',
        );
      }
      campaign = ad.campaignId;
    }
    if (source === LeadSource.CAMPAIGN && !campaign) {
      throw new BadRequestException('Name the campaign this lead came from');
    }
    if (campaign) {
      const c = await this.prisma.marketingCampaign.findUnique({
        where: { id: campaign },
      });
      if (!c) throw new NotFoundException('Campaign not found');
      if (c.status === CampaignStatus.CANCELLED) {
        throw new BadRequestException('That campaign was cancelled');
      }
    }
    return { campaignId: campaign, adId: adId ?? null };
  }

  /** Leads go to people who can work them. */
  private async assertAssignee(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user || !user.isActive)
      throw new BadRequestException('No such active user');
    const may = await this.permissions.has(
      { sub: user.id, role: user.role.name },
      'leads.write',
    );
    if (!may) {
      throw new BadRequestException('That person cannot work leads');
    }
  }

  async create(dto: CreateLeadDto, user: JwtPayload) {
    const attribution = await this.resolveAttribution(
      dto.source,
      dto.campaignId,
      dto.adId,
    );
    const manageAll = await this.manageAll(user);
    let assignedToId = dto.assignedToId ?? null;
    if (assignedToId && assignedToId !== user.sub) {
      if (!manageAll)
        throw new ForbiddenException('Only a manager assigns leads to others');
      await this.assertAssignee(assignedToId);
    }
    // A marketer's own lead is theirs to work unless a manager says so.
    if (!assignedToId && !manageAll) assignedToId = user.sub;

    const { estimatedValue, nextFollowUpAt, ...rest } = dto;
    return this.reference.withReference('lead', (reference) =>
      this.prisma.lead.create({
        data: {
          ...rest,
          ...attribution,
          reference,
          phone: dto.phone.trim(),
          phoneNormalized: normalizePhone(dto.phone),
          assignedToId,
          createdById: user.sub,
          estimatedValue:
            estimatedValue != null ? new Prisma.Decimal(estimatedValue) : null,
          nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null,
        },
        include: LIST_INCLUDE,
      }),
    );
  }

  async update(id: string, dto: UpdateLeadDto, user: JwtPayload) {
    const lead = await this.load(id);
    await this.assertCanModify(lead, user);
    // Assignment has its own endpoint and rules.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { estimatedValue, nextFollowUpAt, assignedToId, phone, ...rest } =
      dto;
    const attribution =
      dto.source !== undefined ||
      dto.campaignId !== undefined ||
      dto.adId !== undefined
        ? await this.resolveAttribution(
            dto.source ?? lead.source,
            dto.campaignId !== undefined ? dto.campaignId : lead.campaignId,
            dto.adId !== undefined ? dto.adId : lead.adId,
          )
        : {};
    return this.prisma.lead.update({
      where: { id },
      data: {
        ...rest,
        ...attribution,
        ...(phone
          ? { phone: phone.trim(), phoneNormalized: normalizePhone(phone) }
          : {}),
        ...(estimatedValue !== undefined
          ? {
              estimatedValue:
                estimatedValue != null
                  ? new Prisma.Decimal(estimatedValue)
                  : null,
            }
          : {}),
        ...(nextFollowUpAt !== undefined
          ? { nextFollowUpAt: nextFollowUpAt ? new Date(nextFollowUpAt) : null }
          : {}),
      },
      include: LIST_INCLUDE,
    });
  }

  /**
   * A manual move through the pipeline. QUOTED only comes from drafting a
   * quote, and WON normally from its acceptance; WON by hand needs at least
   * a customer on the lead, or the "won" count would include people nobody
   * has ever billed.
   */
  async changeStatus(id: string, dto: ChangeLeadStatusDto, user: JwtPayload) {
    const lead = await this.load(id);
    await this.assertCanModify(lead, user);
    const to = dto.status;
    if (to === lead.status) {
      throw new BadRequestException(`The lead is already ${to}`);
    }
    if (!LEAD_TRANSITIONS[lead.status].includes(to)) {
      throw new BadRequestException(
        `A ${lead.status} lead cannot be moved to ${to}`,
      );
    }
    if (to === LeadStatus.WON && !lead.customerId) {
      throw new BadRequestException(
        'Convert the lead to a customer before marking it won',
      );
    }
    if (to === LeadStatus.LOST && !dto.lostReason) {
      throw new BadRequestException('Say why the lead was lost');
    }
    const reopening = lead.status === LeadStatus.LOST;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data: {
          status: to,
          ...stageStamps(lead, to),
          ...(to === LeadStatus.LOST
            ? { lostReason: dto.lostReason, lostNote: dto.note ?? null }
            : {}),
          ...(reopening
            ? { lostReason: null, lostNote: null, lostAt: null }
            : {}),
        },
        include: LIST_INCLUDE,
      });
      await tx.marketingActivity.create({
        data: {
          kind: MarketingActivityKind.STATUS_CHANGE,
          userId: user.sub,
          leadId: id,
          customerId: lead.customerId,
          occurredAt: new Date(),
          fromStatus: lead.status,
          toStatus: to,
          notes: dto.note ?? null,
        },
      });
      return updated;
    });
  }

  async assign(id: string, dto: AssignLeadDto, user: JwtPayload) {
    const lead = await this.load(id);
    const manageAll = await this.manageAll(user);
    // Without leads.manageAll one may only claim an unassigned lead.
    if (!manageAll && (lead.assignedToId || dto.assignedToId !== user.sub)) {
      throw new ForbiddenException(
        'Only a manager reassigns leads; you can claim an unassigned one',
      );
    }
    await this.assertAssignee(dto.assignedToId);
    return this.prisma.lead.update({
      where: { id },
      data: { assignedToId: dto.assignedToId },
      include: LIST_INCLUDE,
    });
  }

  /**
   * Logs a call, visit or note on the lead. The first real contact moves a
   * NEW lead to CONTACTED, so nobody has to remember to.
   */
  async logActivity(id: string, dto: LogActivityDto, user: JwtPayload) {
    const lead = await this.load(id);
    await this.assertCanModify(lead, user);
    assertActivity(dto);
    const contact =
      lead.status === LeadStatus.NEW && CONTACT_KINDS.includes(dto.kind);
    return this.prisma.$transaction(async (tx) => {
      const activity = await tx.marketingActivity.create({
        data: {
          ...activityData(dto, user.sub),
          leadId: id,
          customerId: lead.customerId,
          campaignId: dto.campaignId ?? lead.campaignId,
        },
      });
      if (contact || dto.nextFollowUpAt !== undefined) {
        await tx.lead.update({
          where: { id },
          data: {
            ...(contact
              ? {
                  status: LeadStatus.CONTACTED,
                  ...stageStamps(lead, LeadStatus.CONTACTED),
                }
              : {}),
            ...(dto.nextFollowUpAt !== undefined
              ? {
                  nextFollowUpAt: dto.nextFollowUpAt
                    ? new Date(dto.nextFollowUpAt)
                    : null,
                }
              : {}),
          },
        });
      }
      if (contact) {
        await tx.marketingActivity.create({
          data: {
            kind: MarketingActivityKind.STATUS_CHANGE,
            userId: user.sub,
            leadId: id,
            customerId: lead.customerId,
            occurredAt: new Date(),
            fromStatus: LeadStatus.NEW,
            toStatus: LeadStatus.CONTACTED,
          },
        });
      }
      return activity;
    });
  }

  /**
   * Turns a lead into a customer: links an existing one, or creates it with
   * the lead's contact as the primary contact (and a site, if given). A new
   * or merely contacted lead becomes QUALIFIED, since it is now someone the
   * company is ready to quote.
   */
  async convert(id: string, dto: ConvertLeadDto, user: JwtPayload) {
    const lead = await this.load(id);
    await this.assertCanModify(lead, user);
    if (lead.customerId) {
      throw new ConflictException('This lead is already a customer');
    }
    if (lead.status === LeadStatus.LOST) {
      throw new BadRequestException('Reopen a lost lead before converting it');
    }
    if (!dto.customerId && !dto.customer) {
      throw new BadRequestException(
        'Choose an existing customer or describe the new one',
      );
    }
    if (dto.customerId && dto.customer) {
      throw new BadRequestException(
        'Either link an existing customer or create one, not both',
      );
    }
    const qualify =
      lead.status === LeadStatus.NEW || lead.status === LeadStatus.CONTACTED;

    const finish = async (tx: Prisma.TransactionClient, customerId: string) => {
      const updated = await tx.lead.update({
        where: { id },
        data: {
          customerId,
          convertedAt: new Date(),
          ...(qualify
            ? {
                status: LeadStatus.QUALIFIED,
                ...stageStamps(lead, LeadStatus.QUALIFIED),
              }
            : {}),
        },
        include: LIST_INCLUDE,
      });
      const at = new Date();
      // A status row only when the status moved (a new or contacted lead
      // is qualified by converting it): "Qualified → Qualified" says
      // nothing. The conversion itself is its own kind, worded on screen.
      if (qualify)
        await tx.marketingActivity.create({
          data: {
            kind: MarketingActivityKind.STATUS_CHANGE,
            userId: user.sub,
            leadId: id,
            customerId,
            occurredAt: at,
            fromStatus: lead.status,
            toStatus: LeadStatus.QUALIFIED,
          },
        });
      await tx.marketingActivity.create({
        data: {
          kind: MarketingActivityKind.CONVERTED,
          userId: user.sub,
          leadId: id,
          customerId,
          occurredAt: at,
        },
      });
      return updated;
    };

    if (dto.customerId) {
      const customer = await this.prisma.customer.findUnique({
        where: { id: dto.customerId },
        select: { id: true, code: true, name: true },
      });
      if (!customer) throw new NotFoundException('Customer not found');
      const updated = await this.prisma.$transaction((tx) =>
        finish(tx, customer.id),
      );
      return { lead: updated, customer };
    }

    const input = dto.customer!;
    const site = dto.site;
    return this.reference.withReference('customer', (code) =>
      this.prisma.$transaction(async (tx) => {
        const customer = await tx.customer.create({
          data: {
            code,
            name: input.name,
            type: input.type,
            taxNumber: input.taxNumber,
            contacts: {
              create: [
                {
                  name: lead.contactName,
                  phone: lead.phone,
                  email: lead.email,
                  isPrimary: true,
                },
              ],
            },
            ...(site
              ? {
                  sites: {
                    create: [
                      {
                        name: site.name,
                        address: site.address,
                        city: site.city,
                        facilityType: site.facilityType ?? lead.facilityType,
                        branchId: site.branchId ?? lead.branchId,
                      },
                    ],
                  },
                }
              : {}),
          },
          select: { id: true, code: true, name: true },
        });
        const updated = await finish(tx, customer.id);
        return { lead: updated, customer };
      }),
    );
  }

  async remove(id: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: { _count: { select: { quotes: true } } },
    });
    if (!lead) throw new NotFoundException('Lead not found');
    if (lead._count.quotes > 0) {
      throw new BadRequestException(
        'This lead has quotes; mark it lost (duplicate) instead',
      );
    }
    await this.prisma.lead.delete({ where: { id } });
    return { success: true };
  }
}
