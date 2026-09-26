import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ExpenseCategory,
  InvoiceStatus,
  LeadStatus,
  MarketingActivityKind,
  MarketingChannel,
  RoleName,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import { reportWindow } from '../common/date-range';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { COUNTED_SPEND, moneyRatio, ratio } from './campaigns.service';
import type {
  KpiQueryDto,
  SetTargetDto,
  TeamPerformanceQueryDto,
} from './marketing.dto';

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 86_400_000;

interface Scope {
  /** Null = the campaign's whole life. */
  window: { start: Date; end: Date } | null;
  campaignId?: string;
  channel?: MarketingChannel;
  branchId?: string;
}

/** The first day of a YYYY-MM month (UTC) and the first day of the next. */
export function monthBounds(month?: string) {
  const now = new Date();
  const [y, m] = month
    ? month.split('-').map(Number)
    : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  if (Number.isNaN(start.getTime()))
    throw new BadRequestException('Invalid month');
  return { start, end };
}

/** Achievement against a target, null when no target was set. */
function achievement(actual: number, target: number) {
  return target > 0 ? Math.round((actual / target) * 1000) / 10 : null;
}

/**
 * Marketing KPIs (مؤشرات أداء التسويق).
 *
 * Cohort based: the leads *created* in the window, and the spend *incurred*
 * in it. Attribution is last touch, one campaign per lead, and revenue only
 * flows through lead → quote → contract → invoice, so a recent window's ROI
 * looks low until its invoices land. Every ratio with nothing to divide by
 * is null rather than a misleading 0.
 */
@Injectable()
export class MarketingKpiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  kpis(dto: KpiQueryDto) {
    const window = reportWindow(dto.from, dto.to, 90);
    return this.compute({
      window,
      campaignId: dto.campaignId,
      channel: dto.channel,
      branchId: dto.branchId,
    });
  }

  async campaignPerformance(id: string) {
    const campaign = await this.prisma.marketingCampaign.findUnique({
      where: { id },
      include: { ads: { orderBy: { createdAt: 'asc' } } },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const [base, adLeads] = await Promise.all([
      this.compute({ window: null, campaignId: id }),
      this.prisma.lead.groupBy({
        by: ['adId', 'status'],
        where: { campaignId: id, adId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    return {
      ...base,
      ads: campaign.ads.map((ad) => {
        const rows = adLeads.filter((r) => r.adId === ad.id);
        return {
          id: ad.id,
          name: ad.name,
          status: ad.status,
          impressions: ad.impressions,
          clicks: ad.clicks,
          ctrPct: ratio(ad.clicks, ad.impressions, 2),
          leads: rows.reduce((n, r) => n + r._count._all, 0),
          won: rows
            .filter((r) => r.status === LeadStatus.WON)
            .reduce((n, r) => n + r._count._all, 0),
        };
      }),
    };
  }

  private leadWhere(scope: Scope): Prisma.LeadWhereInput {
    return {
      ...(scope.window
        ? { createdAt: { gte: scope.window.start, lte: scope.window.end } }
        : {}),
      ...(scope.campaignId ? { campaignId: scope.campaignId } : {}),
      ...(scope.channel
        ? { campaign: { is: { channel: scope.channel } } }
        : {}),
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    };
  }

  private spendWhere(scope: Scope): Prisma.ExpenseWhereInput {
    return {
      category: ExpenseCategory.MARKETING,
      status: { in: COUNTED_SPEND },
      ...(scope.window
        ? { incurredOn: { gte: scope.window.start, lte: scope.window.end } }
        : {}),
      ...(scope.campaignId ? { campaignId: scope.campaignId } : {}),
      ...(scope.channel
        ? { campaign: { is: { channel: scope.channel } } }
        : {}),
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    };
  }

  async compute(scope: Scope) {
    const leadWhere = this.leadWhere(scope);
    const spendWhere = this.spendWhere(scope);
    const reached = (field: keyof Prisma.LeadWhereInput) =>
      this.prisma.lead.count({
        where: { ...leadWhere, [field]: { not: null } },
      });
    const [
      leads,
      contacted,
      qualified,
      quoted,
      won,
      lost,
      bySourceRows,
      byStatusRows,
      spend,
      unattributed,
      booked,
      invoiced,
      wonDates,
      spendByCampaign,
      leadsByCampaign,
    ] = await Promise.all([
      this.prisma.lead.count({ where: leadWhere }),
      reached('contactedAt'),
      reached('qualifiedAt'),
      reached('quotedAt'),
      reached('wonAt'),
      reached('lostAt'),
      this.prisma.lead.groupBy({
        by: ['source', 'status'],
        where: leadWhere,
        _count: { _all: true },
      }),
      this.prisma.lead.groupBy({
        by: ['status'],
        where: leadWhere,
        _count: { _all: true },
      }),
      this.prisma.expense.aggregate({
        where: spendWhere,
        _sum: { amount: true },
      }),
      // Spend nobody tied to a campaign: reported, never silently dropped.
      scope.campaignId || scope.channel
        ? Promise.resolve(null)
        : this.prisma.expense.aggregate({
            where: { ...spendWhere, campaignId: null },
            _sum: { amount: true },
          }),
      this.prisma.contract.aggregate({
        where: { quote: { is: { lead: { is: leadWhere } } } },
        _sum: { value: true },
      }),
      // Net of tax, like the revenue-and-expenses report.
      this.prisma.invoice.aggregate({
        where: {
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
          contract: {
            is: { quote: { is: { lead: { is: leadWhere } } } },
          },
        },
        _sum: { subtotal: true },
      }),
      this.prisma.lead.findMany({
        where: { ...leadWhere, wonAt: { not: null } },
        select: { createdAt: true, wonAt: true },
        take: 5000,
      }),
      this.prisma.expense.groupBy({
        by: ['campaignId'],
        where: { ...spendWhere, campaignId: { not: null } },
        _sum: { amount: true },
      }),
      this.prisma.lead.groupBy({
        by: ['campaignId', 'status'],
        where: { ...leadWhere, campaignId: { not: null } },
        _count: { _all: true },
      }),
    ]);

    const spent = spend._sum.amount ?? ZERO;
    const bookedValue = booked._sum.value ?? ZERO;
    const invoicedRevenue = invoiced._sum.subtotal ?? ZERO;
    const roi = (revenue: Prisma.Decimal) =>
      spent.isZero()
        ? null
        : Number(revenue.sub(spent).div(spent).mul(100).toDecimalPlaces(1));

    const sources = new Map<string, { leads: number; won: number }>();
    for (const r of bySourceRows) {
      const s = sources.get(r.source) ?? { leads: 0, won: 0 };
      s.leads += r._count._all;
      if (r.status === LeadStatus.WON) s.won += r._count._all;
      sources.set(r.source, s);
    }

    // By channel: campaigns carry the channel, so map campaign ids to it.
    const campaignIds = [
      ...new Set([
        ...spendByCampaign.map((s) => s.campaignId!),
        ...leadsByCampaign.map((l) => l.campaignId!),
      ]),
    ];
    const campaigns = campaignIds.length
      ? await this.prisma.marketingCampaign.findMany({
          where: { id: { in: campaignIds } },
          select: { id: true, channel: true },
        })
      : [];
    const channelOf = new Map(campaigns.map((c) => [c.id, c.channel]));
    const channels = new Map<
      string,
      { spend: Prisma.Decimal; leads: number; won: number }
    >();
    const bucket = (ch: string) => {
      const b = channels.get(ch) ?? { spend: ZERO, leads: 0, won: 0 };
      channels.set(ch, b);
      return b;
    };
    for (const s of spendByCampaign) {
      const b = bucket(channelOf.get(s.campaignId!) ?? 'OTHER');
      b.spend = b.spend.add(s._sum.amount ?? ZERO);
    }
    for (const l of leadsByCampaign) {
      const b = bucket(channelOf.get(l.campaignId!) ?? 'OTHER');
      b.leads += l._count._all;
      if (l.status === LeadStatus.WON) b.won += l._count._all;
    }

    const days = wonDates
      .filter((l) => l.wonAt)
      .map((l) => (l.wonAt!.getTime() - l.createdAt.getTime()) / DAY_MS);

    return {
      from: scope.window?.start.toISOString() ?? null,
      to: scope.window?.end.toISOString() ?? null,
      leads,
      funnel: { contacted, qualified, quoted, won, lost },
      byStatus: Object.fromEntries(
        Object.values(LeadStatus).map((s) => [
          s,
          byStatusRows.find((r) => r.status === s)?._count._all ?? 0,
        ]),
      ),
      conversionRate: ratio(won, leads),
      qualificationRate: ratio(qualified, leads),
      spend: spent.toString(),
      unattributedSpend: unattributed
        ? (unattributed._sum.amount ?? ZERO).toString()
        : null,
      costPerLead: moneyRatio(spent, leads),
      costPerAcquisition: moneyRatio(spent, won),
      bookedValue: bookedValue.toString(),
      invoicedRevenue: invoicedRevenue.toString(),
      roiPct: roi(invoicedRevenue),
      bookedRoiPct: roi(bookedValue),
      avgDaysToWin: days.length
        ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10
        : null,
      bySource: [...sources.entries()]
        .map(([source, v]) => ({ source, ...v }))
        .sort((a, b) => b.leads - a.leads),
      byChannel: [...channels.entries()]
        .map(([channel, v]) => ({
          channel,
          spend: v.spend.toString(),
          leads: v.leads,
          won: v.won,
          costPerLead: moneyRatio(v.spend, v.leads),
        }))
        .sort((a, b) => Number(b.spend) - Number(a.spend) || b.leads - a.leads),
    };
  }

  /**
   * Target against actual per marketer for one month: every active
   * marketing user, plus anyone else (sales) who was assigned leads in it.
   */
  async teamPerformance(dto: TeamPerformanceQueryDto) {
    const { start, end } = monthBounds(dto.month);
    const inMonth = { gte: start, lt: end };
    const [assigned, won, activities, contracts, targets, marketers] =
      await Promise.all([
        this.prisma.lead.groupBy({
          by: ['assignedToId'],
          where: { createdAt: inMonth, assignedToId: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.lead.groupBy({
          by: ['assignedToId'],
          where: { wonAt: inMonth, assignedToId: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.marketingActivity.groupBy({
          by: ['userId', 'kind'],
          where: {
            occurredAt: inMonth,
            // Rows the system writes are not anyone's field work.
            kind: {
              notIn: [
                MarketingActivityKind.STATUS_CHANGE,
                MarketingActivityKind.CONVERTED,
              ],
            },
          },
          _count: { _all: true },
        }),
        this.prisma.contract.findMany({
          where: {
            createdAt: inMonth,
            quote: { is: { lead: { isNot: null } } },
          },
          select: {
            value: true,
            quote: { select: { lead: { select: { assignedToId: true } } } },
          },
          take: 5000,
        }),
        this.prisma.marketingTarget.findMany({ where: { month: start } }),
        this.prisma.user.findMany({
          where: { isActive: true, role: { name: RoleName.MARKETING } },
          select: { id: true },
        }),
      ]);

    const ids = new Set<string>(marketers.map((m) => m.id));
    for (const a of assigned) ids.add(a.assignedToId!);
    for (const t of targets) ids.add(t.userId);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...ids] } },
      select: {
        id: true,
        fullName: true,
        isActive: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
    });

    return {
      month: start.toISOString().slice(0, 7),
      rows: users.map((u) => {
        const leadsAssigned =
          assigned.find((a) => a.assignedToId === u.id)?._count._all ?? 0;
        const wonCount =
          won.find((w) => w.assignedToId === u.id)?._count._all ?? 0;
        const mine = activities.filter((a) => a.userId === u.id);
        const byKind = Object.fromEntries(
          mine.map((a) => [a.kind, a._count._all]),
        );
        const visits =
          (byKind[MarketingActivityKind.SITE_VISIT] ?? 0) +
          (byKind[MarketingActivityKind.FIELD_CANVASS] ?? 0);
        const bookedValue = contracts
          .filter((c) => c.quote?.lead?.assignedToId === u.id)
          .reduce((sum, c) => sum.add(c.value), ZERO);
        const target = targets.find((t) => t.userId === u.id) ?? null;
        return {
          user: { id: u.id, fullName: u.fullName, role: u.role.name },
          leadsAssigned,
          won: wonCount,
          activities: mine.reduce((n, a) => n + a._count._all, 0),
          byKind,
          visits,
          conversionRate: ratio(wonCount, leadsAssigned),
          bookedValue: bookedValue.toString(),
          target: target
            ? {
                leadsTarget: target.leadsTarget,
                wonTarget: target.wonTarget,
                visitsTarget: target.visitsTarget,
                revenueTarget: target.revenueTarget.toString(),
              }
            : null,
          achievement: target
            ? {
                leads: achievement(leadsAssigned, target.leadsTarget),
                won: achievement(wonCount, target.wonTarget),
                visits: achievement(visits, target.visitsTarget),
                revenue: achievement(
                  Number(bookedValue),
                  Number(target.revenueTarget),
                ),
              }
            : null,
        };
      }),
    };
  }

  async setTarget(dto: SetTargetDto, user: JwtPayload) {
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      include: { role: true },
    });
    if (!target || !target.isActive)
      throw new BadRequestException('No such active user');
    const works = await this.permissions.has(
      { sub: target.id, role: target.role.name },
      'leads.write',
    );
    if (!works) {
      throw new BadRequestException(
        'Targets are set for people who work leads',
      );
    }
    const { start } = monthBounds(dto.month);
    const data = {
      leadsTarget: dto.leadsTarget,
      wonTarget: dto.wonTarget,
      visitsTarget: dto.visitsTarget,
      revenueTarget: new Prisma.Decimal(dto.revenueTarget),
      setById: user.sub,
    };
    return this.prisma.marketingTarget.upsert({
      where: { userId_month: { userId: dto.userId, month: start } },
      create: { userId: dto.userId, month: start, ...data },
      update: data,
    });
  }
}
