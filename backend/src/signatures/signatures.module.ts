import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Ip,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { createHash } from 'crypto';
import { Prisma } from '../../generated/prisma/client';
import {
  ContractStatus,
  InspectionStatus,
  QuoteStatus,
  SignatureMethod,
  SignatureParty,
  SignatureSubject,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService, type StoredImage } from '../storage/storage.service';
import { PermissionsService } from '../permissions/permissions.service';
import { AnyAuthenticated } from '../permissions/require-permission.decorator';
import type { PermissionKey } from '../permissions/permission-catalogue';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import type { PdfSignature } from '../pdf/pdf.dto';

/**
 * Signatures (manual §9: "توقيع العميل على تقرير الزيارة"), extended to the
 * other documents a customer puts their name to: the contract, the
 * inspection report and the price quotation.
 *
 * What is captured is a simple electronic signature: a drawn image plus the
 * evidence around it (who signed, in what capacity, when by the server clock,
 * who held the device, from which address and browser, and a hash of what
 * was signed). It is not a certified digital signature, and the UI words it
 * as an acknowledgement.
 *
 * A signature is never edited. A wrong one is voided, with a reason, and
 * captured again; the voided row and its image stay as evidence.
 */

/** Data URL of a PNG; the normalised 600x240 pad export is 5-40 KB. */
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
export const SIGNATURE_MAX_DATA_URL = 360_000;
const SIGNATURE_MAX_BYTES = 256 * 1024;

export class CreateSignatureDto {
  @ApiProperty({ enum: SignatureSubject })
  @IsEnum(SignatureSubject)
  subject: SignatureSubject;
  @ApiProperty() @IsUUID() subjectId: string;
  @ApiProperty({ enum: SignatureParty })
  @IsEnum(SignatureParty)
  party: SignatureParty;
  @ApiProperty({ description: 'data:image/png;base64,…' })
  @IsString()
  @MaxLength(SIGNATURE_MAX_DATA_URL)
  @Matches(PNG_DATA_URL)
  imageDataUrl: string;
  /** Required for the customer; staff signers are named from their account. */
  @ApiPropertyOptional()
  @IsString()
  @Length(2, 120)
  @IsOptional()
  signerName?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  signerTitle?: string;
  @ApiPropertyOptional({ enum: SignatureMethod })
  @IsEnum(SignatureMethod)
  @IsOptional()
  method?: SignatureMethod;
  /** The signer ticked the acknowledgement. */
  @ApiProperty() @IsBoolean() @Equals(true) consent: boolean;
}

export class VoidSignatureDto {
  @ApiProperty() @IsString() @Length(3, 180) reason: string;
}

export class ListSignaturesQueryDto {
  @ApiProperty({ enum: SignatureSubject })
  @IsEnum(SignatureSubject)
  subject: SignatureSubject;
  @ApiProperty() @IsUUID() subjectId: string;
  @ApiPropertyOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  includeVoided?: boolean;
}

/** Which parties may sign which document. */
export const ALLOWED_PARTIES: Record<SignatureSubject, SignatureParty[]> = {
  CONTRACT: [SignatureParty.CUSTOMER, SignatureParty.COMPANY],
  INSPECTION: [SignatureParty.CUSTOMER, SignatureParty.INSPECTOR],
  WORK_ORDER: [SignatureParty.CUSTOMER, SignatureParty.TECHNICIAN],
  QUOTE: [SignatureParty.CUSTOMER, SignatureParty.COMPANY],
};

const READ_KEY: Record<SignatureSubject, PermissionKey> = {
  CONTRACT: 'contracts.read',
  INSPECTION: 'inspections.read',
  WORK_ORDER: 'workOrders.view',
  QUOTE: 'quotes.read',
};

const SIGN_KEY: Record<SignatureSubject, PermissionKey> = {
  CONTRACT: 'signatures.signContract',
  INSPECTION: 'signatures.signInspection',
  WORK_ORDER: 'signatures.signWorkOrder',
  QUOTE: 'signatures.signQuote',
};

const STAFF_PARTIES = new Set<SignatureParty>([
  SignatureParty.COMPANY,
  SignatureParty.INSPECTOR,
  SignatureParty.TECHNICIAN,
]);

const FK: Record<
  SignatureSubject,
  'contractId' | 'inspectionId' | 'workOrderId' | 'quoteId'
> = {
  CONTRACT: 'contractId',
  INSPECTION: 'inspectionId',
  WORK_ORDER: 'workOrderId',
  QUOTE: 'quoteId',
};

type Tx = Prisma.TransactionClient;

type SubjectRef = {
  contractId?: string;
  inspectionId?: string;
  workOrderId?: string;
  quoteId?: string;
};
/** `{ contractId: id }` or its inspection / work-order / quote equivalent. */
function subjectRef(subject: SignatureSubject, id: string): SubjectRef {
  const ref: SubjectRef = { [FK[subject]]: id };
  return ref;
}

export interface Evidence {
  ip?: string | null;
  userAgent?: string | null;
}

export interface RecordSignatureInput {
  subject: SignatureSubject;
  subjectId: string;
  party: SignatureParty;
  image: StoredImage;
  signerName: string;
  signerTitle?: string | null;
  signerUserId?: string | null;
  method?: SignatureMethod | null;
  contentHash?: string | null;
  /** Void an existing active signature of the same party instead of 409. */
  replace?: boolean;
}

export interface SignatureView {
  id: string;
  subject: SignatureSubject;
  party: SignatureParty;
  signerName: string;
  signerTitle: string | null;
  signerUser: { id: string; fullName: string } | null;
  capturedBy: { id: string; fullName: string };
  signedAt: Date;
  method: SignatureMethod | null;
  imageDataUrl: string | null;
  imageSha256: string;
  /** True when what was signed has changed since; null when not tracked. */
  contentChanged: boolean | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

const SIGNATURE_INCLUDE = {
  signerUser: { select: { id: true, fullName: true } },
  capturedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.SignatureInclude;

type SignatureRow = Prisma.SignatureGetPayload<{
  include: typeof SIGNATURE_INCLUDE;
}>;

/** JSON with sorted keys, so the same content always hashes the same. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof (value as { toFixed?: unknown }).toFixed === 'function')
    return JSON.stringify((value as { toString(): string }).toString()); // Prisma.Decimal
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface ContractContent {
  reference: string;
  customerId: string;
  siteId: string;
  frequency: string;
  startDate: Date;
  endDate: Date;
  visitsPerPeriod: number;
  value: { toString(): string };
  scope: string | null;
  terms: string | null;
  services: { serviceTypeId: string }[];
}

/** What a contract signature vouches for. */
export function contractContentHash(c: ContractContent) {
  return sha256(
    stableStringify({
      reference: c.reference,
      customerId: c.customerId,
      siteId: c.siteId,
      frequency: c.frequency,
      startDate: c.startDate,
      endDate: c.endDate,
      visitsPerPeriod: c.visitsPerPeriod,
      value: c.value.toString(),
      scope: c.scope ?? null,
      terms: c.terms ?? null,
      services: c.services.map((s) => s.serviceTypeId).sort(),
    }),
  );
}

export interface InspectionContent {
  overallSeverity: string | null;
  foodAndWaterSources: string | null;
  entryPoints: string | null;
  hygieneAndStorage: string | null;
  contributingFactors: string | null;
  recommendations: string | null;
  findings: {
    pestTypeId: string;
    areaId: string | null;
    severity: string;
    evidence: string | null;
    locationNote: string | null;
  }[];
}

/** What an inspection acknowledgement vouches for: the findings and advice. */
export function inspectionContentHash(i: InspectionContent) {
  return sha256(
    stableStringify({
      overallSeverity: i.overallSeverity,
      foodAndWaterSources: i.foodAndWaterSources,
      entryPoints: i.entryPoints,
      hygieneAndStorage: i.hygieneAndStorage,
      contributingFactors: i.contributingFactors,
      recommendations: i.recommendations,
      findings: i.findings
        .map((f) =>
          stableStringify({
            pestTypeId: f.pestTypeId,
            areaId: f.areaId,
            severity: f.severity,
            evidence: f.evidence,
            locationNote: f.locationNote,
          }),
        )
        .sort(),
    }),
  );
}

export interface QuoteContent {
  reference: string;
  customerId: string;
  siteId: string | null;
  title: string | null;
  validUntil: Date | null;
  terms: string | null;
  notes: string | null;
  discountAmount: { toString(): string };
  taxRate: { toString(): string };
  subtotal: { toString(): string };
  total: { toString(): string };
  lines: {
    serviceTypeId: string;
    description: string | null;
    areaSqm: { toString(): string } | null;
    quantity: { toString(): string };
    unitPrice: { toString(): string };
    discountRate: { toString(): string };
    lineTotal: { toString(): string };
  }[];
}

/**
 * What a quote signature vouches for: the scope, the prices and the terms, so
 * an edit after it was signed shows as "changed after signing".
 */
export function quoteContentHash(q: QuoteContent) {
  return sha256(
    stableStringify({
      reference: q.reference,
      customerId: q.customerId,
      siteId: q.siteId,
      title: q.title,
      validUntil: q.validUntil,
      terms: q.terms ?? null,
      notes: q.notes ?? null,
      discountAmount: q.discountAmount.toString(),
      taxRate: q.taxRate.toString(),
      subtotal: q.subtotal.toString(),
      total: q.total.toString(),
      lines: q.lines
        .map((l) =>
          stableStringify({
            serviceTypeId: l.serviceTypeId,
            description: l.description ?? null,
            areaSqm: l.areaSqm?.toString() ?? null,
            quantity: l.quantity.toString(),
            unitPrice: l.unitPrice.toString(),
            discountRate: l.discountRate.toString(),
            lineTotal: l.lineTotal.toString(),
          }),
        )
        .sort(),
    }),
  );
}

interface SubjectState {
  /** Why a new signature is refused, or null when it may be signed. */
  closedReason: string | null;
  inspectorId?: string | null;
  technicianId?: string | null;
  contentHash: string | null;
}

@Injectable()
export class SignaturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly permissions: PermissionsService,
  ) {}

  // --- capture ------------------------------------------------------------

  async create(dto: CreateSignatureDto, user: JwtPayload, evidence: Evidence) {
    this.assertParty(dto.subject, dto.party);
    await this.assertMay(user, READ_KEY[dto.subject]);
    await this.assertMay(user, SIGN_KEY[dto.subject]);
    const state = await this.subjectState(
      this.prisma,
      dto.subject,
      dto.subjectId,
    );
    if (state.closedReason) throw new BadRequestException(state.closedReason);
    await this.assertSignerRole(dto.subject, dto.party, state, user);
    const signer = await this.resolveSigner(dto.party, dto.signerName, user);

    const image = await this.storeImage(dto.imageDataUrl);
    try {
      const row = await this.prisma.$transaction((tx) =>
        this.recordInTx(
          tx,
          {
            subject: dto.subject,
            subjectId: dto.subjectId,
            party: dto.party,
            image,
            signerName: signer.name,
            signerUserId: signer.userId,
            signerTitle: dto.signerTitle?.trim() || null,
            method: dto.method ?? null,
            contentHash: state.contentHash,
          },
          user,
          evidence,
        ),
      );
      const [view] = await this.present([row], state.contentHash);
      return view;
    } catch (err) {
      // Storage is not in the transaction; do not leave an orphaned image.
      await this.storage.remove(image.key);
      throw err;
    }
  }

  /** Validates and stores the PNG. Call before the transaction. */
  storeImage(dataUrl: string) {
    if (!PNG_DATA_URL.test(dataUrl) || dataUrl.length > SIGNATURE_MAX_DATA_URL)
      throw new BadRequestException('Signature must be a PNG image');
    return this.storage.saveDataUrl(dataUrl, 'signatures', {
      maxBytes: SIGNATURE_MAX_BYTES,
      minSize: [50, 20],
      maxSize: [2000, 1000],
    });
  }

  /**
   * Writes the row inside the caller's transaction, enforcing one active
   * signature per party. Used by POST /signatures and by the completion of a
   * work order or an inspection, where the signature is part of the same
   * write as the rest of the record.
   */
  async recordInTx(
    tx: Tx,
    input: RecordSignatureInput,
    user: JwtPayload,
    evidence: Evidence,
  ): Promise<SignatureRow> {
    this.assertParty(input.subject, input.party);
    const active = await tx.signature.findFirst({
      where: {
        ...subjectRef(input.subject, input.subjectId),
        party: input.party,
        voidedAt: null,
      },
    });
    if (active) {
      if (!input.replace)
        throw new ConflictException(
          'This party has already signed. Void that signature first.',
        );
      await tx.signature.update({
        where: { id: active.id },
        data: {
          voidedAt: new Date(),
          voidedById: user.sub,
          voidReason: 'Re-completed',
        },
      });
    }
    return tx.signature.create({
      data: {
        subject: input.subject,
        party: input.party,
        ...subjectRef(input.subject, input.subjectId),
        imageKey: input.image.key,
        imageSha256: input.image.sha256,
        contentHash: input.contentHash ?? null,
        method: input.method ?? null,
        signerName: input.signerName.trim().slice(0, 120),
        signerTitle: input.signerTitle?.trim().slice(0, 120) || null,
        signerUserId: input.signerUserId ?? null,
        capturedById: user.sub,
        ip: evidence.ip?.slice(0, 191) ?? null,
        userAgent: evidence.userAgent?.slice(0, 512) ?? null,
      },
      include: SIGNATURE_INCLUDE,
    });
  }

  // --- reading ------------------------------------------------------------

  async list(
    query: ListSignaturesQueryDto,
    user: JwtPayload,
  ): Promise<SignatureView[]> {
    await this.assertMay(user, READ_KEY[query.subject]);
    return this.forSubject(query.subject, query.subjectId, {
      includeVoided: query.includeVoided,
    });
  }

  /**
   * The signatures on one record, images inline. For callers that have
   * already checked the reader may see the record (its own GET endpoint).
   */
  async forSubject(
    subject: SignatureSubject,
    subjectId: string,
    opts: { includeVoided?: boolean } = {},
  ): Promise<SignatureView[]> {
    const rows = await this.prisma.signature.findMany({
      where: {
        ...subjectRef(subject, subjectId),
        ...(opts.includeVoided ? {} : { voidedAt: null }),
      },
      include: SIGNATURE_INCLUDE,
      orderBy: { signedAt: 'asc' },
    });
    if (!rows.length) return [];
    const state = await this.subjectState(
      this.prisma,
      subject,
      subjectId,
    ).catch(() => null);
    return this.present(rows, state?.contentHash ?? null);
  }

  /** Signatures ready to draw into a PDF, after the reader's permission check. */
  async forPdf(
    subject: SignatureSubject,
    subjectId: string,
    user: JwtPayload,
  ): Promise<PdfSignature[]> {
    await this.assertMay(user, READ_KEY[subject]);
    const rows = await this.prisma.signature.findMany({
      where: { ...subjectRef(subject, subjectId), voidedAt: null },
      orderBy: { signedAt: 'asc' },
    });
    return Promise.all(
      rows.map(async (r) => ({
        party: r.party,
        signerName: r.signerName,
        signerTitle: r.signerTitle,
        signedAt: r.signedAt,
        method: r.method,
        image: await this.storage.read(r.imageKey).catch(() => null),
      })),
    );
  }

  /** Whether the customer has signed this inspection (it is then locked). */
  async customerHasSigned(inspectionId: string) {
    const n = await this.prisma.signature.count({
      where: { inspectionId, party: SignatureParty.CUSTOMER, voidedAt: null },
    });
    return n > 0;
  }

  async present(
    rows: SignatureRow[],
    currentHash: string | null,
  ): Promise<SignatureView[]> {
    return Promise.all(
      rows.map(async (r) => {
        const bytes = await this.storage.read(r.imageKey).catch(() => null);
        return {
          id: r.id,
          subject: r.subject,
          party: r.party,
          signerName: r.signerName,
          signerTitle: r.signerTitle,
          signerUser: r.signerUser,
          capturedBy: r.capturedBy,
          signedAt: r.signedAt,
          method: r.method,
          imageDataUrl: bytes
            ? `data:image/png;base64,${bytes.toString('base64')}`
            : null,
          imageSha256: r.imageSha256,
          contentChanged:
            r.contentHash && currentHash ? r.contentHash !== currentHash : null,
          voidedAt: r.voidedAt,
          voidReason: r.voidReason,
        };
      }),
    );
  }

  // --- voiding ------------------------------------------------------------

  async void(id: string, dto: VoidSignatureDto, user: JwtPayload) {
    const row = await this.prisma.signature.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Signature not found');
    await this.assertMay(user, READ_KEY[row.subject]);
    await this.assertMay(user, 'signatures.void');
    if (row.voidedAt)
      throw new BadRequestException('This signature is already void');
    // The storage object is kept: a voided signature is still evidence.
    const updated = await this.prisma.signature.update({
      where: { id },
      data: {
        voidedAt: new Date(),
        voidedById: user.sub,
        voidReason: dto.reason.trim(),
      },
      include: SIGNATURE_INCLUDE,
    });
    const [view] = await this.present([updated], null);
    return view;
  }

  // --- rules --------------------------------------------------------------

  private assertParty(subject: SignatureSubject, party: SignatureParty) {
    if (!ALLOWED_PARTIES[subject].includes(party))
      throw new BadRequestException(
        `A ${subject.toLowerCase()} is not signed by ${party.toLowerCase()}`,
      );
  }

  private async assertMay(user: JwtPayload, key: PermissionKey) {
    if (!(await this.permissions.has(user, key)))
      throw new ForbiddenException('Insufficient permission for this action');
  }

  /**
   * The inspector signs their own inspection, and the technician (or the
   * customer, on the technician's device) their own visit, unless the caller
   * may act for others.
   */
  private async assertSignerRole(
    subject: SignatureSubject,
    party: SignatureParty,
    state: SubjectState,
    user: JwtPayload,
  ) {
    if (
      subject === SignatureSubject.INSPECTION &&
      party === SignatureParty.INSPECTOR
    ) {
      if (
        state.inspectorId !== user.sub &&
        !(await this.permissions.has(user, 'inspections.write'))
      )
        throw new ForbiddenException(
          'Only the inspector can sign as inspector',
        );
    }
    if (subject === SignatureSubject.WORK_ORDER) {
      if (
        state.technicianId &&
        state.technicianId !== user.sub &&
        !(await this.permissions.has(user, 'workOrders.actForOthers'))
      )
        throw new ForbiddenException(
          'This work order belongs to another technician',
        );
    }
  }

  /** A staff signer is named from their account, never from the request. */
  private async resolveSigner(
    party: SignatureParty,
    signerName: string | undefined,
    user: JwtPayload,
  ) {
    if (STAFF_PARTIES.has(party)) {
      const me = await this.prisma.user.findUnique({
        where: { id: user.sub },
        select: { fullName: true },
      });
      if (!me) throw new ForbiddenException('Unknown signer');
      return { name: me.fullName, userId: user.sub };
    }
    const name = signerName?.trim();
    if (!name || name.length < 2)
      throw new BadRequestException('The customer signer’s name is required');
    return { name, userId: null };
  }

  /** Loads the parent, its signing window and the hash of its content. */
  async subjectState(
    db: Tx | PrismaService,
    subject: SignatureSubject,
    id: string,
  ): Promise<SubjectState> {
    if (subject === SignatureSubject.CONTRACT) {
      const c = await db.contract.findUnique({
        where: { id },
        include: { services: { select: { serviceTypeId: true } } },
      });
      if (!c) throw new NotFoundException('Contract not found');
      const open: ContractStatus[] = [
        ContractStatus.DRAFT,
        ContractStatus.ACTIVE,
        ContractStatus.SUSPENDED,
      ];
      return {
        closedReason: open.includes(c.status)
          ? null
          : `A ${c.status.toLowerCase()} contract cannot be signed`,
        contentHash: contractContentHash(c),
      };
    }
    if (subject === SignatureSubject.INSPECTION) {
      const i = await db.inspection.findUnique({
        where: { id },
        include: { findings: true },
      });
      if (!i) throw new NotFoundException('Inspection not found');
      return {
        closedReason:
          i.status === InspectionStatus.COMPLETED
            ? null
            : 'Only a completed inspection can be signed',
        inspectorId: i.inspectorId,
        contentHash: inspectionContentHash(i),
      };
    }
    if (subject === SignatureSubject.QUOTE) {
      const q = await db.quote.findUnique({
        where: { id },
        include: { lines: true },
      });
      if (!q) throw new NotFoundException('Quote not found');
      // A quote is signed to issue it, to accept it, and once accepted; a
      // rejected or expired one is history.
      const open: QuoteStatus[] = [
        QuoteStatus.DRAFT,
        QuoteStatus.SENT,
        QuoteStatus.ACCEPTED,
      ];
      return {
        closedReason: open.includes(q.status)
          ? null
          : `A ${q.status.toLowerCase()} quote cannot be signed`,
        contentHash: quoteContentHash(q),
      };
    }
    const wo = await db.workOrder.findUnique({
      where: { id },
      include: { visit: { select: { technicianId: true } } },
    });
    if (!wo) throw new NotFoundException('Work order not found');
    const closed: WorkOrderStatus[] = [
      WorkOrderStatus.APPROVED,
      WorkOrderStatus.CLOSED,
    ];
    return {
      closedReason: closed.includes(wo.status)
        ? 'An approved or closed work order cannot be signed'
        : null,
      technicianId: wo.visit.technicianId,
      contentHash: null,
    };
  }
}

@ApiTags('signatures')
@ApiBearerAuth()
@Controller('signatures')
export class SignaturesController {
  constructor(private readonly service: SignaturesService) {}

  // Access depends on the document signed (contracts, inspections, work
  // orders each have their own read and sign permissions), so the service
  // checks it per request rather than a single route-level key.
  @AnyAuthenticated()
  @RateLimit(30, 60)
  @Post()
  @ApiOperation({
    summary:
      'Capture a signature on a contract, quote, inspection or work order (§9)',
  })
  create(
    @Body() dto: CreateSignatureDto,
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.service.create(dto, user, { ip, userAgent });
  }

  @AnyAuthenticated()
  @Get()
  @ApiOperation({ summary: 'The signatures on one record, images inline' })
  list(
    @Query() query: ListSignaturesQueryDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.list(query, user);
  }

  @AnyAuthenticated()
  @Post(':id/void')
  @ApiOperation({
    summary: 'Void a signature, with a reason; it is kept as evidence',
  })
  void(
    @Param('id') id: string,
    @Body() dto: VoidSignatureDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.void(id, dto, user);
  }
}

@Module({
  controllers: [SignaturesController],
  providers: [SignaturesService],
  exports: [SignaturesService],
})
export class SignaturesModule {}
