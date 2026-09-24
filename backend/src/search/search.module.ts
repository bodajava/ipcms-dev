import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { PermissionsService } from '../permissions/permissions.service';
import type { PermissionKey } from '../permissions/permission-catalogue';
import type { JwtPayload } from '../auth/jwt-payload.interface';

export class SearchDto {
  @ApiPropertyOptional() @IsString() @IsOptional() q?: string;
}

export interface SearchHit {
  /** Which list the hit belongs to; the client maps it to a route. */
  group: string;
  id: string;
  /** What the record is called — a reference, a name, a code. */
  label: string;
  /** One line of context, so two similar labels can be told apart. */
  detail: string | null;
}

// Which permission opens each group: the same one that opens the owning
// module's list. A technician searching must not receive invoice hits through
// a side door the list pages would have refused them. Work orders are open to
// whoever lists them and to the field staff who carry them out.
const GROUP_PERMISSION: Record<string, readonly PermissionKey[]> = {
  customers: ['customers.read'],
  sites: ['sites.read'],
  workOrders: ['workOrders.list', 'workOrders.execute'],
  complaints: ['complaints.read'],
  invoices: ['invoices.read'],
  products: ['inventory.read'],
  leads: ['leads.read'],
};

const PER_GROUP = 5;

// A typed stand-in for a group this role may not search, so skipping the
// query does not collapse the result type to any[].
const emptyOf = <T>(): Promise<T[]> => Promise.resolve([]);

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(
    term: string,
    granted: ReadonlySet<PermissionKey>,
  ): Promise<SearchHit[]> {
    // No `mode: 'insensitive'`: that is Postgres-only and throws on MariaDB,
    // whose utf8mb4_unicode_ci collation already compares case-insensitively.
    const like = { contains: term };
    const may = (group: string) =>
      GROUP_PERMISSION[group]?.some((key) => granted.has(key)) ?? false;

    // Only the groups this role may see are queried at all, so an
    // unauthorised group costs nothing rather than being fetched and
    // discarded afterwards.
    const [
      customers,
      sites,
      workOrders,
      complaints,
      invoices,
      products,
      leads,
    ] = await Promise.all([
      may('customers')
        ? this.prisma.customer.findMany({
            where: { OR: [{ name: like }, { code: like }] },
            take: PER_GROUP,
            select: { id: true, name: true, code: true },
          })
        : emptyOf<{ id: string; name: string; code: string }>(),
      may('sites')
        ? this.prisma.site.findMany({
            where: { OR: [{ name: like }, { city: like }] },
            take: PER_GROUP,
            select: {
              id: true,
              name: true,
              city: true,
              customer: { select: { name: true } },
            },
          })
        : emptyOf<{
            id: string;
            name: string;
            city: string | null;
            customer: { name: string } | null;
          }>(),
      may('workOrders')
        ? this.prisma.workOrder.findMany({
            where: { reference: like },
            take: PER_GROUP,
            select: {
              id: true,
              reference: true,
              visit: { select: { site: { select: { name: true } } } },
            },
          })
        : emptyOf<{
            id: string;
            reference: string;
            visit: { site: { name: string } | null } | null;
          }>(),
      may('complaints')
        ? this.prisma.complaint.findMany({
            where: { OR: [{ reference: like }, { subject: like }] },
            take: PER_GROUP,
            select: { id: true, reference: true, subject: true },
          })
        : emptyOf<{ id: string; reference: string; subject: string }>(),
      may('invoices')
        ? this.prisma.invoice.findMany({
            where: { reference: like },
            take: PER_GROUP,
            select: {
              id: true,
              reference: true,
              customer: { select: { name: true } },
            },
          })
        : emptyOf<{
            id: string;
            reference: string;
            customer: { name: string } | null;
          }>(),
      may('products')
        ? this.prisma.product.findMany({
            where: {
              OR: [{ nameEn: like }, { nameAr: like }, { code: like }],
            },
            take: PER_GROUP,
            select: { id: true, code: true, nameEn: true },
          })
        : emptyOf<{ id: string; code: string; nameEn: string }>(),
      may('leads')
        ? this.prisma.lead.findMany({
            where: {
              OR: [
                { reference: like },
                { contactName: like },
                { companyName: like },
                { phone: like },
              ],
            },
            take: PER_GROUP,
            select: {
              id: true,
              reference: true,
              contactName: true,
              companyName: true,
            },
          })
        : emptyOf<{
            id: string;
            reference: string;
            contactName: string;
            companyName: string | null;
          }>(),
    ]);

    return [
      ...customers.map((c) => ({
        group: 'customers',
        id: c.id,
        label: c.name,
        detail: c.code,
      })),
      ...sites.map((s) => ({
        group: 'sites',
        id: s.id,
        label: s.name,
        detail: [s.customer?.name, s.city].filter(Boolean).join(' · ') || null,
      })),
      ...workOrders.map((w) => ({
        group: 'workOrders',
        id: w.id,
        label: w.reference,
        detail: w.visit?.site?.name ?? null,
      })),
      ...complaints.map((c) => ({
        group: 'complaints',
        id: c.id,
        label: c.reference,
        detail: c.subject,
      })),
      ...invoices.map((i) => ({
        group: 'invoices',
        id: i.id,
        label: i.reference,
        detail: i.customer?.name ?? null,
      })),
      ...products.map((p) => ({
        group: 'products',
        id: p.id,
        label: p.nameEn,
        detail: p.code,
      })),
      ...leads.map((l) => ({
        group: 'leads',
        id: l.id,
        label: l.contactName,
        detail: [l.reference, l.companyName].filter(Boolean).join(' · '),
      })),
    ];
  }
}

@ApiTags('search')
@ApiBearerAuth()
@Controller('search')
export class SearchController {
  constructor(
    private readonly service: SearchService,
    private readonly permissions: PermissionsService,
  ) {}

  // Every signed-in role may search. What comes back is only what their role
  // is already allowed to open.
  @RequirePermission('search.use')
  @Get()
  @ApiOperation({ summary: 'Search records the caller is allowed to open' })
  async search(@Query() dto: SearchDto, @CurrentUser() user: JwtPayload) {
    const term = dto.q?.trim() ?? '';
    // Under two characters nearly everything matches, which is not a search.
    if (term.length < 2) return [];
    return this.service.search(term, await this.permissions.forUser(user));
  }
}

@Module({
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
