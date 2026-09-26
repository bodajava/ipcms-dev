import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  CampaignStatus,
  ExpenseStatus,
  LeadStatus,
  MarketingActivityKind,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { paginated } from '../common/dto/pagination.dto';
import { reportWindow } from '../common/date-range';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import type {
  ActivityQueryDto,
  CampaignQueryDto,
  CreateAdDto,
  CreateCampaignDto,
  LogActivityDto,
  UpdateAdDto,
  UpdateCampaignDto,
} from './marketing.dto';

/** Spend that has reached the books: a pending claim is a request, not a cost. */
export const COUNTED_SPEND: ExpenseStatus[] = [
  ExpenseStatus.APPROVED,
  ExpenseStatus.PAID,
];

const TERMINAL: CampaignStatus[] = [
  CampaignStatus.CANCELLED,
  CampaignStatus.COMPLETED,
];

/** A ratio, or null when there is nothing to divide by (never a fake 0). */
export function ratio(n: number, d: number, dp = 1): number | null {
  if (!d) return null;
  const f = 10 ** dp;
  return Math.round((n / d) * 100 * f) / f;
}

export function moneyRatio(
  n: Prisma.Decimal,
  d: number | Prisma.Decimal,
): string | null {
  const den = new Prisma.Decimal(d);
  if (den.isZero()) return null;
  return n.div(den).toDecimalPlaces(2).toString();
}

const USER = { select: { id: true, fullName: true } } as const;

/**
 * Campaigns and their ads (الحملات والإعلانات). Spend is never stored on a
 * campaign: it is the approved MARKETING expenses that name it, so the P&L,
 * the campaign card and the ROI figure are always the same number.
 */
@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async list(dto: CampaignQueryDto) {
    const where: Prisma.MarketingCampaignWhereInput = {
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.channel ? { channel: dto.channel } : {}),
      ...(dto.q
        ? {
            OR: [
              { reference: { contains: dto.q } },
              { name: { contains: dto.q } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.marketingCampaign.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        include: {
          owner: USER,
          branch: { select: { id: true, nameAr: true, nameEn: true } },
          _count: { select: { ads: true } },
        },
      }),
      this.prisma.marketingCampaign.count({ where }),
    ]);
    const stats = await this.statsFor(items.map((c) => c.id));
    return paginated(
      items.map((c) => ({ ...c, ...stats(c.id, c.budget) })),
      total,
      dto,
    );
  }

  /** Spend, lead and win counts for a page of campaigns, in three queries. */
  private async statsFor(ids: string[]) {
    const [spend, leads] = ids.length
      ? await Promise.all([
          this.prisma.expense.groupBy({
            by: ['campaignId'],
            where: { campaignId: { in: ids }, status: { in: COUNTED_SPEND } },
            _sum: { amount: true },
          }),
          this.prisma.lead.groupBy({
            by: ['campaignId', 'status'],
            where: { campaignId: { in: ids } },
            _count: { _all: true },
          }),
        ])
      : [[], []];
    return (id: string, budget: Prisma.Decimal) => {
      const spent =
        spend.find((s) => s.campaignId === id)?._sum.amount ??
        new Prisma.Decimal(0);
      const mine = leads.filter((l) => l.campaignId === id);
      const leadCount = mine.reduce((n, l) => n + l._count._all, 0);
      const wonCount = mine
        .filter((l) => l.status === LeadStatus.WON)
        .reduce((n, l) => n + l._count._all, 0);
      return {
        spend: spent.toString(),
        budgetUsedPct: budget.isZero()
          ? null
          : Number(spent.div(budget).mul(100).toDecimalPlaces(1)),
        leadCount,
        wonCount,
        costPerLead: moneyRatio(spent, leadCount),
      };
    };
  }

  async findOne(id: string) {
    const campaign = await this.prisma.marketingCampaign.findUnique({
      where: { id },
      include: {
        owner: USER,
        createdBy: USER,
        branch: { select: { id: true, nameAr: true, nameEn: true } },
        ads: { orderBy: { createdAt: 'asc' } },
        leads: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            reference: true,
            contactName: true,
            companyName: true,
            status: true,
            createdAt: true,
            assignedTo: USER,
          },
        },
        expenses: {
          orderBy: { incurredOn: 'desc' },
          select: {
            id: true,
            amount: true,
            incurredOn: true,
            description: true,
            status: true,
            reference: true,
            payee: true,
            recordedBy: USER,
          },
        },
      },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const stats = await this.statsFor([id]);
    const adLeads = await this.prisma.lead.groupBy({
      by: ['adId'],
      where: { campaignId: id, adId: { not: null } },
      _count: { _all: true },
    });
    return {
      ...campaign,
      ...stats(id, campaign.budget),
      ads: campaign.ads.map((ad) => ({
        ...ad,
        ctrPct: ratio(ad.clicks, ad.impressions, 2),
        leads: adLeads.find((a) => a.adId === ad.id)?._count._all ?? 0,
      })),
    };
  }

  private assertDates(start: Date, end: Date | null) {
    if (Number.isNaN(start.getTime()))
      throw new BadRequestException('Invalid start date');
    if (end && end < start) {
      throw new BadRequestException('A campaign cannot end before it starts');
    }
  }

  create(dto: CreateCampaignDto, user: JwtPayload) {
    const { startDate, endDate, budget, ...rest } = dto;
    const start = new Date(startDate);
    const end = endDate ? new Date(endDate) : null;
    this.assertDates(start, end);
    return this.reference.withReference('marketingCampaign', (reference) =>
      this.prisma.marketingCampaign.create({
        data: {
          ...rest,
          reference,
          startDate: start,
          endDate: end,
          budget: new Prisma.Decimal(budget ?? 0),
          createdById: user.sub,
        },
      }),
    );
  }

  async update(id: string, dto: UpdateCampaignDto) {
    const campaign = await this.prisma.marketingCampaign.findUnique({
      where: { id },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status === CampaignStatus.CANCELLED) {
      throw new BadRequestException('A cancelled campaign cannot be changed');
    }
    // A completed campaign is history; it may only be reopened.
    if (
      campaign.status === CampaignStatus.COMPLETED &&
      dto.status !== CampaignStatus.ACTIVE
    ) {
      throw new BadRequestException(
        'A completed campaign can only be reopened as active',
      );
    }
    const { startDate, endDate, budget, ...rest } = dto;
    const start = startDate ? new Date(startDate) : campaign.startDate;
    const end =
      endDate !== undefined
        ? endDate
          ? new Date(endDate)
          : null
        : campaign.endDate;
    this.assertDates(start, end);
    return this.prisma.marketingCampaign.update({
      where: { id },
      data: {
        ...rest,
        startDate: start,
        endDate: end,
        ...(budget !== undefined ? { budget: new Prisma.Decimal(budget) } : {}),
      },
    });
  }

  // --- ads -------------------------------------------------------------------

  private assertMetrics(impressions: number, clicks: number) {
    if (clicks > impressions) {
      throw new BadRequestException(
        'An ad cannot have more clicks than impressions',
      );
    }
  }

  private async assertTrackingCode(code: string | undefined, adId?: string) {
    if (!code) return;
    const clash = await this.prisma.marketingAd.findUnique({
      where: { trackingCode: code },
    });
    if (clash && clash.id !== adId) {
      throw new ConflictException('That tracking code is already in use');
    }
  }

  async createAd(campaignId: string, dto: CreateAdDto) {
    const campaign = await this.prisma.marketingCampaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (TERMINAL.includes(campaign.status)) {
      throw new BadRequestException('This campaign is closed');
    }
    this.assertMetrics(dto.impressions ?? 0, dto.clicks ?? 0);
    await this.assertTrackingCode(dto.trackingCode);
    const { startDate, endDate, trackingCode, ...rest } = dto;
    return this.prisma.marketingAd.create({
      data: {
        ...rest,
        campaignId,
        trackingCode: trackingCode?.trim() || null,
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
      },
    });
  }

  async updateAd(id: string, dto: UpdateAdDto) {
    const ad = await this.prisma.marketingAd.findUnique({ where: { id } });
    if (!ad) throw new NotFoundException('Ad not found');
    this.assertMetrics(
      dto.impressions ?? ad.impressions,
      dto.clicks ?? ad.clicks,
    );
    await this.assertTrackingCode(dto.trackingCode, id);
    const { startDate, endDate, trackingCode, ...rest } = dto;
    return this.prisma.marketingAd.update({
      where: { id },
      data: {
        ...rest,
        ...(trackingCode !== undefined
          ? { trackingCode: trackingCode.trim() || null }
          : {}),
        ...(startDate !== undefined
          ? { startDate: startDate ? new Date(startDate) : null }
          : {}),
        ...(endDate !== undefined
          ? { endDate: endDate ? new Date(endDate) : null }
          : {}),
      },
    });
  }

  async deleteAd(id: string) {
    const ad = await this.prisma.marketingAd.findUnique({
      where: { id },
      include: { _count: { select: { leads: true } } },
    });
    if (!ad) throw new NotFoundException('Ad not found');
    if (ad._count.leads > 0) {
      throw new BadRequestException(
        'This ad has produced leads; set it to ended instead',
      );
    }
    await this.prisma.marketingAd.delete({ where: { id } });
    return { success: true };
  }

  // --- activities --------------------------------------------------------------

  async activities(dto: ActivityQueryDto) {
    const { start, end } = reportWindow(dto.from, dto.to, 30);
    const where: Prisma.MarketingActivityWhereInput = {
      occurredAt: { gte: start, lte: end },
      ...(dto.userId ? { userId: dto.userId } : {}),
      ...(dto.kind ? { kind: dto.kind } : {}),
      ...(dto.campaignId ? { campaignId: dto.campaignId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.marketingActivity.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { occurredAt: 'desc' },
        include: {
          user: USER,
          lead: { select: { id: true, reference: true, contactName: true } },
          campaign: { select: { id: true, reference: true, name: true } },
        },
      }),
      this.prisma.marketingActivity.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  /** Field work not tied to one lead: a canvass, an exhibition stand. */
  async logActivity(dto: LogActivityDto, user: JwtPayload) {
    assertActivity(dto);
    if (dto.campaignId) {
      const campaign = await this.prisma.marketingCampaign.findUnique({
        where: { id: dto.campaignId },
      });
      if (!campaign) throw new NotFoundException('Campaign not found');
    }
    return this.prisma.marketingActivity.create({
      data: activityData(dto, user.sub),
    });
  }
}

/** Rules every logged activity obeys, lead-bound or not. */
export function assertActivity(dto: LogActivityDto) {
  if (dto.kind === MarketingActivityKind.STATUS_CHANGE) {
    throw new BadRequestException(
      'Status changes are recorded by changing the status',
    );
  }
  if (dto.kind === MarketingActivityKind.CONVERTED) {
    throw new BadRequestException(
      'A conversion is recorded by converting the lead',
    );
  }
  if ((dto.latitude == null) !== (dto.longitude == null)) {
    throw new BadRequestException(
      'Give both latitude and longitude, or neither',
    );
  }
  if (dto.occurredAt && new Date(dto.occurredAt).getTime() > Date.now() + 6e4) {
    throw new BadRequestException('An activity cannot be logged in the future');
  }
}

export function activityData(dto: LogActivityDto, userId: string) {
  return {
    kind: dto.kind,
    userId,
    campaignId: dto.campaignId ?? null,
    occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
    durationMinutes: dto.durationMinutes ?? null,
    location: dto.location ?? null,
    latitude: dto.latitude != null ? new Prisma.Decimal(dto.latitude) : null,
    longitude: dto.longitude != null ? new Prisma.Decimal(dto.longitude) : null,
    outcome: dto.outcome ?? null,
    notes: dto.notes ?? null,
  };
}
