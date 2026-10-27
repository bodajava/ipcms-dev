import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  ContractStatus,
  LeadStatus,
  QuoteEventKind,
  QuoteStatus,
  SignatureSubject,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { SignaturesService } from '../signatures/signatures.module';
import { ReferenceService } from '../common/reference.service';
import { paginated } from '../common/dto/pagination.dto';
import { PdfRendererService } from '../pdf/pdf-renderer.service';
import { CompanyProfileService } from '../pdf/company-profile.service';
import { quoteDocument } from '../pdf/commercial-documents';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { priceQuote } from './quote-pricing';
import { advanceLead } from '../marketing/lead-rules';
import type {
  AcceptQuoteDto,
  CreateQuoteDto,
  QuoteLineDto,
  QuoteListQueryDto,
  RejectQuoteDto,
  UpdateQuoteDto,
} from './quotes.dto';

const DAY_MS = 86_400_000;

/** Statuses a customer can still say yes or no to. */
const OPEN: QuoteStatus[] = [QuoteStatus.DRAFT, QuoteStatus.SENT];

const LIST_INCLUDE = {
  customer: { select: { id: true, name: true, code: true } },
  site: { select: { id: true, name: true, city: true } },
  createdBy: { select: { id: true, fullName: true } },
  contracts: { select: { id: true, reference: true, status: true } },
  lead: { select: { id: true, reference: true, contactName: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.QuoteInclude;

const DETAIL_INCLUDE = {
  lead: { select: { id: true, reference: true, contactName: true } },
  customer: {
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      taxNumber: true,
      contacts: {
        orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }],
        take: 3,
      },
    },
  },
  site: {
    select: {
      id: true,
      name: true,
      address: true,
      city: true,
      facilityType: true,
    },
  },
  inspection: {
    select: {
      id: true,
      reference: true,
      scheduledAt: true,
      completedAt: true,
      overallSeverity: true,
      site: { select: { id: true, name: true } },
    },
  },
  lines: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: {
      serviceType: {
        select: {
          id: true,
          code: true,
          nameAr: true,
          nameEn: true,
          kind: true,
        },
      },
    },
  },
  // In the contracts list's row shape, so the UI can reuse its dialogs.
  contracts: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      reference: true,
      status: true,
      frequency: true,
      startDate: true,
      endDate: true,
      value: true,
      customer: { select: { id: true, name: true } },
      site: { select: { id: true, name: true, city: true } },
      _count: { select: { visits: true } },
    },
  },
  createdBy: { select: { id: true, fullName: true } },
  events: {
    orderBy: { createdAt: 'asc' },
    include: { actor: { select: { id: true, fullName: true } } },
  },
} satisfies Prisma.QuoteInclude;

type Tx = Prisma.TransactionClient;

/** Days until validity ends (negative once past), or null with no date. */
export function daysToExpiry(validUntil: Date | null, now = new Date()) {
  if (!validUntil) return null;
  return Math.ceil((validUntil.getTime() - now.getTime()) / DAY_MS);
}

function expiryFacts(
  q: { status: QuoteStatus; validUntil: Date | null },
  now: Date,
) {
  const days = daysToExpiry(q.validUntil, now);
  return {
    isExpired:
      q.status === QuoteStatus.EXPIRED ||
      (OPEN.includes(q.status) && q.validUntil != null && q.validUntil < now),
    daysToExpiry: days,
  };
}

/**
 * Quotes (عروض الأسعار, manual §6): priced, sent, then accepted into a
 * contract or rejected. Every transition is written to QuoteEvent with who
 * made it, which is what the detail page's timeline reads.
 *
 * Expiry has no scheduler (the API also runs serverless), so an open quote
 * past its validity is flipped to EXPIRED lazily, by {@link expireStale},
 * whenever quotes are read or acted on.
 */
@Injectable()
export class QuotesService {
  private readonly logger = new Logger(QuotesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
    private readonly pdf: PdfRendererService,
    private readonly company: CompanyProfileService,
    private readonly signatures: SignaturesService,
  ) {}

  /**
   * The quotation as the customer receives it, rendered from the database,
   * with the signatures captured on it (read here, after the permission check,
   * never sent by the client).
   */
  async documentPdf(id: string, locale: 'ar' | 'en', user: JwtPayload) {
    const quote = await this.findOne(id);
    const profile = await this.company.get();
    const dto = quoteDocument(quote, locale, {
      currency: profile.currency,
      timeZone: profile.timezone,
    });
    const buffer = await this.pdf.render(dto, {
      generatedBy: await this.company.userName(user.sub),
      signatures: await this.signatures.forPdf(
        SignatureSubject.QUOTE,
        id,
        user,
      ),
    });
    return { buffer, title: dto.title };
  }

  /**
   * Flips every open quote whose validity has passed to EXPIRED and records
   * it on the timeline. Idempotent and backed by the (status, validUntil)
   * index. It never throws into a read: a failed sweep is logged and the
   * next read tries again.
   */
  async expireStale(now = new Date()): Promise<number> {
    try {
      const stale = await this.prisma.quote.findMany({
        where: { status: { in: OPEN }, validUntil: { lt: now } },
        select: { id: true },
        take: 500,
      });
      if (!stale.length) return 0;
      const ids = stale.map((q) => q.id);
      await this.prisma.$transaction(async (tx) => {
        // Re-checked in the update, so a quote accepted a moment ago is not
        // expired behind the accepter's back.
        const updated = await tx.quote.updateMany({
          where: {
            id: { in: ids },
            status: { in: OPEN },
            validUntil: { lt: now },
          },
          data: { status: QuoteStatus.EXPIRED },
        });
        if (updated.count > 0) {
          const flipped = await tx.quote.findMany({
            where: { id: { in: ids }, status: QuoteStatus.EXPIRED },
            select: {
              id: true,
              events: {
                where: { kind: QuoteEventKind.EXPIRED },
                select: { id: true },
              },
            },
          });
          const data = flipped
            .filter((q) => q.events.length === 0)
            .map((q) => ({
              quoteId: q.id,
              kind: QuoteEventKind.EXPIRED,
              toStatus: QuoteStatus.EXPIRED,
              actorId: null,
              createdAt: now,
            }));
          if (data.length) await tx.quoteEvent.createMany({ data });
        }
      });
      return ids.length;
    } catch (err) {
      this.logger.warn(`Quote expiry sweep failed: ${(err as Error).message}`);
      return 0;
    }
  }

  async findAll(dto: QuoteListQueryDto) {
    await this.expireStale();
    const now = new Date();
    const and: Prisma.QuoteWhereInput[] = [];
    if (dto.status) and.push({ status: dto.status });
    if (dto.customerId) and.push({ customerId: dto.customerId });
    if (dto.siteId) and.push({ siteId: dto.siteId });
    const createdAt: Prisma.DateTimeFilter = {};
    if (dto.from) createdAt.gte = new Date(dto.from);
    if (dto.to) createdAt.lte = new Date(dto.to);
    if (dto.from || dto.to) and.push({ createdAt });
    if (dto.expiringInDays) {
      and.push({
        status: { in: OPEN },
        validUntil: {
          gte: now,
          lte: new Date(now.getTime() + dto.expiringInDays * DAY_MS),
        },
      });
    }
    const q = dto.q?.trim();
    if (q) {
      // No `mode: 'insensitive'`: it is Postgres-only and throws on MariaDB,
      // whose utf8mb4_unicode_ci collation is already case-insensitive.
      and.push({
        OR: [
          { reference: { contains: q } },
          { title: { contains: q } },
          { customer: { name: { contains: q } } },
          { customer: { code: { contains: q } } },
        ],
      });
    }
    const where: Prisma.QuoteWhereInput = and.length ? { AND: and } : {};
    const orderBy: Prisma.QuoteOrderByWithRelationInput[] = [
      { [dto.sort ?? 'createdAt']: dto.dir ?? 'desc' },
      { id: 'asc' },
    ];
    const [items, total] = await Promise.all([
      this.prisma.quote.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy,
        include: LIST_INCLUDE,
      }),
      this.prisma.quote.count({ where }),
    ]);
    return paginated(
      items.map((row) => ({ ...row, ...expiryFacts(row, now) })),
      total,
      dto,
    );
  }

  /** The strip above the list: pipeline, awaiting answer, expiring, conversion. */
  async stats() {
    await this.expireStale();
    const now = new Date();
    const since = new Date(now.getTime() - 90 * DAY_MS);
    const [byStatusRows, open, accepted90, decided90, expiringSoon] =
      await Promise.all([
        this.prisma.quote.groupBy({ by: ['status'], _count: { _all: true } }),
        this.prisma.quote.aggregate({
          where: { status: { in: OPEN } },
          _sum: { total: true },
        }),
        this.prisma.quote.aggregate({
          where: { status: QuoteStatus.ACCEPTED, acceptedAt: { gte: since } },
          _sum: { total: true },
          _count: { _all: true },
        }),
        this.prisma.quote.count({
          where: {
            OR: [
              { status: QuoteStatus.ACCEPTED, acceptedAt: { gte: since } },
              { status: QuoteStatus.REJECTED, rejectedAt: { gte: since } },
              { status: QuoteStatus.EXPIRED, validUntil: { gte: since } },
            ],
          },
        }),
        this.prisma.quote.count({
          where: {
            status: { in: OPEN },
            validUntil: { gte: now, lte: new Date(now.getTime() + 7 * DAY_MS) },
          },
        }),
      ]);
    const byStatus = Object.fromEntries(
      Object.values(QuoteStatus).map((s) => [s, 0]),
    ) as Record<QuoteStatus, number>;
    for (const row of byStatusRows) byStatus[row.status] = row._count._all;
    return {
      byStatus,
      openValue: (open._sum.total ?? new Prisma.Decimal(0)).toString(),
      acceptedValue90d: (
        accepted90._sum.total ?? new Prisma.Decimal(0)
      ).toString(),
      conversionRate90d: decided90
        ? Math.round((accepted90._count._all / decided90) * 1000) / 10
        : null,
      expiringSoon,
    };
  }

  async findOne(id: string) {
    await this.expireStale();
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: DETAIL_INCLUDE,
    });
    if (!quote) throw new NotFoundException('Quote not found');
    const [revisedFrom, revisions] = await Promise.all([
      quote.revisedFromId
        ? this.prisma.quote.findUnique({
            where: { id: quote.revisedFromId },
            select: { id: true, reference: true, status: true },
          })
        : null,
      this.prisma.quote.findMany({
        where: { revisedFromId: id },
        orderBy: { createdAt: 'asc' },
        select: { id: true, reference: true, status: true, createdAt: true },
      }),
    ]);
    const contact = quote.customer.contacts[0] ?? null;
    return {
      ...quote,
      ...expiryFacts(quote, new Date()),
      gross: quote.subtotal.add(quote.discountTotal).toString(),
      lineDiscounts: quote.discountTotal.sub(quote.discountAmount).toString(),
      revisedFrom,
      revisions,
      // The customer's primary contact, offered as the signer's name.
      defaultSigner: contact
        ? { name: contact.name, title: contact.role }
        : null,
      signatures: await this.signatures.forSubject(SignatureSubject.QUOTE, id),
    };
  }

  private async load(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: { lines: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
    });
    if (!quote) throw new NotFoundException('Quote not found');
    return quote;
  }

  /** A site and inspection on a quote must be the quoted customer's own. */
  private async assertBelongs(
    customerId: string,
    siteId?: string | null,
    inspectionId?: string | null,
  ) {
    const [customer, site, inspection] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: customerId },
        select: { id: true },
      }),
      siteId
        ? this.prisma.site.findUnique({
            where: { id: siteId },
            select: { customerId: true },
          })
        : null,
      inspectionId
        ? this.prisma.inspection.findUnique({
            where: { id: inspectionId },
            select: { customerId: true, siteId: true },
          })
        : null,
    ]);
    if (!customer) throw new NotFoundException('Customer not found');
    if (siteId) {
      if (!site) throw new NotFoundException('Site not found');
      if (site.customerId !== customerId)
        throw new BadRequestException(
          'That site belongs to a different customer',
        );
    }
    if (inspectionId) {
      if (!inspection) throw new NotFoundException('Inspection not found');
      if (inspection.customerId !== customerId)
        throw new BadRequestException(
          'That inspection belongs to a different customer',
        );
    }
    return { inspectionSiteId: inspection?.siteId ?? null };
  }

  private linesData(
    lines: QuoteLineDto[],
    priced: ReturnType<typeof priceQuote>,
  ) {
    return lines.map((line, i) => ({
      sortOrder: i,
      serviceTypeId: line.serviceTypeId,
      description: line.description?.trim() || null,
      areaSqm: line.areaSqm != null ? new Prisma.Decimal(line.areaSqm) : null,
      quantity: priced.lines[i].quantity,
      unitPrice: priced.lines[i].unitPrice,
      discountRate: priced.lines[i].discountRate,
      lineTotal: priced.lines[i].lineTotal,
    }));
  }

  private static money(priced: ReturnType<typeof priceQuote>) {
    return {
      subtotal: priced.subtotal,
      discountAmount: priced.discountAmount,
      discountTotal: priced.discountTotal,
      taxRate: priced.taxRate,
      taxTotal: priced.taxTotal,
      total: priced.total,
    };
  }

  private static event(
    tx: Tx,
    quoteId: string,
    kind: QuoteEventKind,
    actorId: string | null,
    toStatus?: QuoteStatus | null,
    note?: string | null,
  ) {
    return tx.quoteEvent.create({
      data: {
        quoteId,
        kind,
        actorId,
        toStatus: toStatus ?? null,
        note: note ?? null,
      },
    });
  }

  /**
   * A quote answers a lead only once the lead is that customer: convert the
   * lead first, so the attribution chain lead → quote → contract holds.
   */
  private async assertLead(leadId: string, customerId: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new NotFoundException('Lead not found');
    if (lead.customerId !== customerId) {
      throw new BadRequestException(
        'That lead is not this customer; convert the lead first',
      );
    }
    if (lead.status === LeadStatus.WON || lead.status === LeadStatus.LOST) {
      throw new BadRequestException(
        `The lead is ${lead.status.toLowerCase()}; reopen it before quoting`,
      );
    }
  }

  async create(dto: CreateQuoteDto, user: JwtPayload) {
    const {
      lines,
      taxRate = 0,
      discountAmount = 0,
      validUntil,
      siteId,
      inspectionId,
      leadId,
      ...rest
    } = dto;
    if (!lines?.length)
      throw new BadRequestException('A quote needs at least one line');
    if (leadId) await this.assertLead(leadId, dto.customerId);
    const { inspectionSiteId } = await this.assertBelongs(
      dto.customerId,
      siteId,
      inspectionId,
    );
    const priced = priceQuote(lines, taxRate, discountAmount);

    return this.reference.withReference('quote', (reference) =>
      this.prisma.$transaction(async (tx) => {
        const quote = await tx.quote.create({
          data: {
            ...rest,
            reference,
            siteId: siteId ?? inspectionSiteId,
            inspectionId: inspectionId ?? null,
            leadId: leadId ?? null,
            createdById: user.sub,
            validUntil: validUntil ? new Date(validUntil) : null,
            ...QuotesService.money(priced),
            lines: { create: this.linesData(lines, priced) },
          },
          include: {
            lines: { include: { serviceType: true } },
            customer: true,
          },
        });
        await QuotesService.event(
          tx,
          quote.id,
          QuoteEventKind.CREATED,
          user.sub,
          QuoteStatus.DRAFT,
        );
        // Drafting a quote for a lead is what moves it to QUOTED.
        if (leadId) {
          await advanceLead(
            tx,
            leadId,
            LeadStatus.QUOTED,
            user.sub,
            `Quote ${reference}`,
          );
        }
        return quote;
      }),
    );
  }

  /** Edit a draft. Once sent, the customer holds a copy; revise instead. */
  async update(id: string, dto: UpdateQuoteDto, user: JwtPayload) {
    const quote = await this.load(id);
    if (quote.status !== QuoteStatus.DRAFT) {
      throw new BadRequestException(
        'Only a draft quote can be edited; revise it instead',
      );
    }
    const siteId = dto.siteId !== undefined ? dto.siteId : quote.siteId;
    const inspectionId =
      dto.inspectionId !== undefined ? dto.inspectionId : quote.inspectionId;
    await this.assertBelongs(quote.customerId, siteId, inspectionId);

    const lines: QuoteLineDto[] =
      dto.lines ??
      quote.lines.map((l) => ({
        serviceTypeId: l.serviceTypeId,
        description: l.description ?? undefined,
        areaSqm: l.areaSqm != null ? Number(l.areaSqm) : undefined,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        discountRate: Number(l.discountRate),
      }));
    if (!lines.length)
      throw new BadRequestException('A quote needs at least one line');
    const priced = priceQuote(
      lines,
      dto.taxRate ?? quote.taxRate,
      dto.discountAmount ?? quote.discountAmount,
    );

    return this.prisma.$transaction(async (tx) => {
      await tx.quoteLine.deleteMany({ where: { quoteId: id } });
      const updated = await tx.quote.update({
        where: { id },
        data: {
          siteId,
          inspectionId,
          ...(dto.title !== undefined ? { title: dto.title || null } : {}),
          ...(dto.terms !== undefined ? { terms: dto.terms || null } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes || null } : {}),
          ...(dto.validUntil !== undefined
            ? { validUntil: dto.validUntil ? new Date(dto.validUntil) : null }
            : {}),
          ...QuotesService.money(priced),
          lines: { create: this.linesData(lines, priced) },
        },
      });
      await QuotesService.event(tx, id, QuoteEventKind.UPDATED, user.sub);
      return updated;
    });
  }

  async send(id: string, user: JwtPayload) {
    await this.expireStale();
    const quote = await this.load(id);
    if (quote.status !== QuoteStatus.DRAFT) {
      throw new BadRequestException(
        `Only a draft quote can be sent (this one is ${quote.status})`,
      );
    }
    if (quote.validUntil && quote.validUntil < new Date()) {
      throw new BadRequestException(
        'This quote’s validity has already ended; extend it before sending',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.quote.update({
        where: { id },
        data: { status: QuoteStatus.SENT, sentAt: new Date() },
      });
      await QuotesService.event(
        tx,
        id,
        QuoteEventKind.SENT,
        user.sub,
        QuoteStatus.SENT,
      );
      return updated;
    });
  }

  async reject(id: string, dto: RejectQuoteDto, user: JwtPayload) {
    const quote = await this.load(id);
    if (!OPEN.includes(quote.status)) {
      throw new BadRequestException(
        `Only a draft or sent quote can be rejected (this one is ${quote.status})`,
      );
    }
    const reason = dto.reason?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.quote.update({
        where: { id },
        data: {
          status: QuoteStatus.REJECTED,
          rejectedAt: new Date(),
          rejectedReason: reason,
        },
      });
      await QuotesService.event(
        tx,
        id,
        QuoteEventKind.REJECTED,
        user.sub,
        QuoteStatus.REJECTED,
        reason,
      );
      return updated;
    });
  }

  // Accept → contract, in one transaction. The quote's service lines become
  // the contract's covered services, its total the contract value and its
  // terms the contract's terms.
  async accept(id: string, dto: AcceptQuoteDto, user: JwtPayload) {
    await this.expireStale();
    const quote = await this.load(id);
    if (quote.status === QuoteStatus.ACCEPTED) {
      throw new BadRequestException('This quote has already been accepted');
    }
    if (!OPEN.includes(quote.status)) {
      throw new BadRequestException(
        `A ${quote.status.toLowerCase()} quote cannot be accepted`,
      );
    }
    if (quote.validUntil && quote.validUntil < new Date()) {
      throw new BadRequestException(
        'This quote’s validity has ended; revise it to re-offer the price',
      );
    }

    const siteId = dto.siteId ?? quote.siteId;
    if (!siteId) {
      throw new BadRequestException('Choose the site the contract covers');
    }
    const site = await this.prisma.site.findUnique({ where: { id: siteId } });
    if (!site) throw new NotFoundException('Site not found');
    if (site.customerId !== quote.customerId) {
      throw new BadRequestException(
        'That site belongs to a different customer',
      );
    }

    const serviceTypeIds = [
      ...new Set(quote.lines.map((l) => l.serviceTypeId)),
    ];
    const scope =
      dto.scope?.trim() ||
      quote.lines
        .map((l) => l.description?.trim())
        .filter(Boolean)
        .join('\n') ||
      null;

    return this.reference.withReference('contract', (reference) =>
      this.prisma.$transaction(async (tx) => {
        // Conditional, so two people accepting at once make one contract.
        const flipped = await tx.quote.updateMany({
          where: { id, status: { in: OPEN } },
          data: {
            status: QuoteStatus.ACCEPTED,
            acceptedAt: new Date(),
            ...(quote.siteId ? {} : { siteId }),
          },
        });
        if (flipped.count === 0) {
          throw new BadRequestException('This quote is no longer open');
        }
        const contract = await tx.contract.create({
          data: {
            reference,
            customerId: quote.customerId,
            siteId,
            quoteId: quote.id,
            status: ContractStatus.ACTIVE,
            frequency: dto.frequency,
            startDate: new Date(dto.startDate),
            endDate: new Date(dto.endDate),
            visitsPerPeriod: dto.visitsPerPeriod ?? 1,
            value: quote.total,
            scope,
            terms: quote.terms,
            services: {
              create: serviceTypeIds.map((serviceTypeId) => ({
                serviceTypeId,
              })),
            },
          },
          include: {
            services: { include: { serviceType: true } },
            customer: true,
            site: true,
          },
        });
        await QuotesService.event(
          tx,
          id,
          QuoteEventKind.ACCEPTED,
          user.sub,
          QuoteStatus.ACCEPTED,
          contract.reference,
        );
        // In the same transaction: a contract never exists without its lead
        // being counted as won.
        if (quote.leadId) {
          await advanceLead(
            tx,
            quote.leadId,
            LeadStatus.WON,
            user.sub,
            `Quote ${quote.reference} accepted → contract ${contract.reference}`,
          );
        }
        return contract;
      }),
    );
  }

  /**
   * Cut a new draft from a sent, rejected or expired quote: same customer,
   * site, lines and terms, a fresh reference and no validity date, linked
   * back through revisedFromId. The original is left as it was.
   */
  async revise(id: string, user: JwtPayload) {
    await this.expireStale();
    const quote = await this.load(id);
    const revisable: QuoteStatus[] = [
      QuoteStatus.SENT,
      QuoteStatus.REJECTED,
      QuoteStatus.EXPIRED,
    ];
    if (!revisable.includes(quote.status)) {
      throw new BadRequestException(
        `Only a sent, rejected or expired quote can be revised (this one is ${quote.status})`,
      );
    }
    return this.reference.withReference('quote', (reference) =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.quote.create({
          data: {
            reference,
            customerId: quote.customerId,
            siteId: quote.siteId,
            inspectionId: quote.inspectionId,
            title: quote.title,
            terms: quote.terms,
            notes: quote.notes,
            subtotal: quote.subtotal,
            discountAmount: quote.discountAmount,
            discountTotal: quote.discountTotal,
            taxRate: quote.taxRate,
            taxTotal: quote.taxTotal,
            total: quote.total,
            validUntil: null,
            revisedFromId: quote.id,
            leadId: quote.leadId,
            createdById: user.sub,
            lines: {
              create: quote.lines.map((l, i) => ({
                sortOrder: i,
                serviceTypeId: l.serviceTypeId,
                description: l.description,
                areaSqm: l.areaSqm,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                discountRate: l.discountRate,
                lineTotal: l.lineTotal,
              })),
            },
          },
        });
        await QuotesService.event(
          tx,
          created.id,
          QuoteEventKind.CREATED,
          user.sub,
          QuoteStatus.DRAFT,
          quote.reference,
        );
        await QuotesService.event(
          tx,
          quote.id,
          QuoteEventKind.REVISED,
          user.sub,
          null,
          created.reference,
        );
        return created;
      }),
    );
  }
}
