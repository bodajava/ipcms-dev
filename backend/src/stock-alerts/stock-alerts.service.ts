import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import {
  NotificationKind,
  RoleName,
  SeverityLevel,
  StockAlertKind,
  StockAlertStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { KvService } from '../kv/kv.service';
import { MailService, type StockDigestGroup } from '../mail/mail.service';
import { PermissionsService } from '../permissions/permissions.service';
import { NotificationsService } from '../notifications/notifications.module';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { paginated } from '../common/dto/pagination.dto';
import type { PermissionKey } from '../permissions/permission-catalogue';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import type {
  AcknowledgeStockAlertDto,
  StockAlertQueryDto,
  StockAlertSettingsDto,
} from './stock-alerts.dto';

const DAY_MS = 86_400_000;
/** A condition that cleared and came back within this long reopens quietly. */
const FLAP_WINDOW_MS = DAY_MS;
export const DEFAULT_EXPIRY_WARNING_DAYS = 60;
export const DEFAULT_DIGEST_HOUR = 7;

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3,
};

const LIVE: StockAlertStatus[] = [
  StockAlertStatus.OPEN,
  StockAlertStatus.ACKNOWLEDGED,
];

/** A condition that should currently be alerting. */
export interface AlertCandidate {
  dedupeKey: string;
  kind: StockAlertKind;
  severity: SeverityLevel;
  productId: string;
  warehouseId: string | null;
  batchId: string | null;
  quantity: Prisma.Decimal | null;
  threshold: Prisma.Decimal | null;
  expiryDate: Date | null;
}

export interface RefreshResult {
  created: number;
  reopened: number;
  escalated: number;
  resolved: number;
  open: number;
}

type Scope = { productIds?: string[] };

const D0 = () => new Prisma.Decimal(0);

/** The evaluator's rules, pure so they can be tested without a database. */
export function lowStockSeverity(onHand: Prisma.Decimal): SeverityLevel {
  return onHand.lessThanOrEqualTo(0)
    ? SeverityLevel.HIGH
    : SeverityLevel.MEDIUM;
}

export function expirySeverity(
  expiryDate: Date,
  now: Date,
): { kind: StockAlertKind; severity: SeverityLevel } {
  if (expiryDate.getTime() < now.getTime()) {
    return { kind: StockAlertKind.EXPIRED, severity: SeverityLevel.HIGH };
  }
  const days = (expiryDate.getTime() - now.getTime()) / DAY_MS;
  return {
    kind: StockAlertKind.EXPIRING,
    severity: days <= 14 ? SeverityLevel.HIGH : SeverityLevel.MEDIUM,
  };
}

/**
 * Stock alerts (تنبيهات المخازن والاستوك, manual §11).
 *
 * {@link refresh} compares what should be alerting now (low stock company
 * wide and per warehouse, expiring and expired batches, negative balances,
 * balances that drifted from the ledger) with the live alert rows, and
 * creates, escalates or resolves them. A new alert notifies the people who
 * hold `stockAlerts.notify`, in the warehouse's branch.
 *
 * There is no scheduler (the API also runs on shared hosting and
 * serverless). Stock-changing operations refresh the products they touched
 * right after they commit; time-based conditions (expiry) are swept at most
 * once an hour, triggered by traffic (the bell's poll, the alert center)
 * or by a cron job calling POST /stock-alerts/sweep.
 *
 * A new alert (any severity) notifies the people who hold `stockAlerts.notify`
 * or `procurement.write` (purchasing), in the warehouse's branch, and always
 * senior management.
 */
@Injectable()
export class StockAlertsService implements OnModuleInit {
  private readonly logger = new Logger(StockAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: KvService,
    private readonly mail: MailService,
    private readonly permissions: PermissionsService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  onModuleInit() {
    this.notifications.onPoll(() => this.maybeSweep());
  }

  // --- settings -----------------------------------------------------------

  async settings() {
    const s = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
      select: {
        expiryWarningDays: true,
        stockDigestHour: true,
        timezone: true,
      },
    });
    return {
      expiryWarningDays: s?.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS,
      stockDigestHour:
        s === null ? DEFAULT_DIGEST_HOUR : (s.stockDigestHour ?? null),
      timezone: s?.timezone ?? process.env.TZ ?? 'Africa/Cairo',
    };
  }

  async updateSettings(dto: StockAlertSettingsDto) {
    const existing = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
      select: { id: true },
    });
    // The row is written by the setup wizard; before that there is nothing
    // to attach a policy to.
    if (!existing) {
      throw new BadRequestException('Finish the setup wizard first');
    }
    await this.prisma.companySettings.update({
      where: { id: 'singleton' },
      data: {
        ...(dto.expiryWarningDays !== undefined
          ? { expiryWarningDays: dto.expiryWarningDays }
          : {}),
        ...(dto.stockDigestHour !== undefined
          ? { stockDigestHour: dto.stockDigestHour }
          : {}),
      },
    });
    // A new window changes what counts as expiring, so re-evaluate now.
    void this.refresh().catch((err: unknown) => this.logFailure(err));
    return this.settings();
  }

  // --- evaluation ---------------------------------------------------------

  /** Everything that should be alerting now, keyed by dedupeKey. */
  async evaluate(
    scope: Scope = {},
    now = new Date(),
  ): Promise<Map<string, AlertCandidate>> {
    const productFilter = scope.productIds
      ? { productId: { in: scope.productIds } }
      : {};
    const { expiryWarningDays } = await this.settings();
    const horizon = new Date(now.getTime() + expiryWarningDays * DAY_MS);

    const [balances, products, negative, expiring] = await Promise.all([
      this.prisma.productBatch.groupBy({
        by: ['productId', 'warehouseId'],
        where: { ...productFilter, warehouse: { isActive: true } },
        _sum: { quantity: true },
      }),
      this.prisma.product.findMany({
        where: {
          isActive: true,
          ...(scope.productIds ? { id: { in: scope.productIds } } : {}),
        },
        select: {
          id: true,
          reorderLevel: true,
          warehouseLevels: {
            where: { warehouse: { isActive: true } },
            select: { warehouseId: true, reorderLevel: true },
          },
        },
      }),
      this.prisma.productBatch.findMany({
        where: { ...productFilter, quantity: { lt: 0 } },
        select: {
          id: true,
          productId: true,
          warehouseId: true,
          quantity: true,
        },
      }),
      this.prisma.productBatch.findMany({
        where: {
          ...productFilter,
          quantity: { gt: 0 },
          expiryDate: { not: null, lte: horizon },
          product: { isActive: true },
          warehouse: { isActive: true },
        },
        select: {
          id: true,
          productId: true,
          warehouseId: true,
          quantity: true,
          expiryDate: true,
        },
      }),
    ]);

    const byProduct = new Map<string, Prisma.Decimal>();
    const byLocation = new Map<string, Prisma.Decimal>();
    for (const row of balances) {
      const qty = row._sum.quantity ?? D0();
      byProduct.set(
        row.productId,
        (byProduct.get(row.productId) ?? D0()).add(qty),
      );
      byLocation.set(`${row.productId}:${row.warehouseId}`, qty);
    }

    const out = new Map<string, AlertCandidate>();
    const put = (c: AlertCandidate) => out.set(c.dedupeKey, c);

    for (const p of products) {
      const total = byProduct.get(p.id) ?? D0();
      const hasReorderLevel = p.reorderLevel.greaterThan(0);
      // A product with no reorder level never warns while it dwindles, but it
      // must still be reported once it has run out. "Was stocked" means it has
      // batch rows; a product never received is not "out of stock".
      const ranOut =
        !hasReorderLevel && byProduct.has(p.id) && total.lessThanOrEqualTo(0);
      if (
        (hasReorderLevel && total.lessThanOrEqualTo(p.reorderLevel)) ||
        ranOut
      ) {
        put({
          dedupeKey: `low:${p.id}`,
          kind: StockAlertKind.LOW_STOCK,
          severity: lowStockSeverity(total),
          productId: p.id,
          warehouseId: null,
          batchId: null,
          quantity: total,
          threshold: p.reorderLevel,
          expiryDate: null,
        });
      }
      for (const level of p.warehouseLevels) {
        if (!level.reorderLevel.greaterThan(0)) continue;
        // No batch row there at all is a balance of zero, not "no data".
        const bal = byLocation.get(`${p.id}:${level.warehouseId}`) ?? D0();
        if (bal.lessThanOrEqualTo(level.reorderLevel)) {
          put({
            dedupeKey: `wlow:${p.id}:${level.warehouseId}`,
            kind: StockAlertKind.WAREHOUSE_LOW_STOCK,
            severity: lowStockSeverity(bal),
            productId: p.id,
            warehouseId: level.warehouseId,
            batchId: null,
            quantity: bal,
            threshold: level.reorderLevel,
            expiryDate: null,
          });
        }
      }
    }

    for (const b of negative) {
      put({
        dedupeKey: `neg:${b.id}`,
        kind: StockAlertKind.NEGATIVE_STOCK,
        severity: SeverityLevel.CRITICAL,
        productId: b.productId,
        warehouseId: b.warehouseId,
        batchId: b.id,
        quantity: b.quantity,
        threshold: D0(),
        expiryDate: null,
      });
    }

    for (const b of expiring) {
      if (!b.expiryDate) continue;
      const { kind, severity } = expirySeverity(b.expiryDate, now);
      put({
        dedupeKey: `${kind === StockAlertKind.EXPIRED ? 'expd' : 'exp'}:${b.id}`,
        kind,
        severity,
        productId: b.productId,
        warehouseId: b.warehouseId,
        batchId: b.id,
        quantity: b.quantity,
        threshold: null,
        expiryDate: b.expiryDate,
      });
    }

    // Ledger drift is a full-sweep check: it reads the whole ledger.
    if (!scope.productIds) {
      const [sums, batches] = await Promise.all([
        this.prisma.stockMovement.groupBy({
          by: ['batchId'],
          _sum: { quantity: true },
        }),
        this.prisma.productBatch.findMany({
          select: {
            id: true,
            productId: true,
            warehouseId: true,
            quantity: true,
          },
        }),
      ]);
      const ledger = new Map(
        sums.map((s) => [s.batchId, s._sum.quantity ?? D0()]),
      );
      for (const b of batches) {
        const expected = ledger.get(b.id) ?? D0();
        if (!expected.equals(b.quantity)) {
          put({
            dedupeKey: `drift:${b.id}`,
            kind: StockAlertKind.LEDGER_DRIFT,
            severity: SeverityLevel.HIGH,
            productId: b.productId,
            warehouseId: b.warehouseId,
            batchId: b.id,
            quantity: b.quantity,
            threshold: expected,
            expiryDate: null,
          });
        }
      }
    }
    return out;
  }

  /**
   * Brings the alert rows in line with {@link evaluate}. With `productIds`
   * only those products are looked at (after a stock movement); without,
   * everything, including the ledger drift check.
   */
  async refresh(scope: Scope = {}, now = new Date()): Promise<RefreshResult> {
    const candidates = await this.evaluate(scope, now);
    const live = await this.prisma.stockAlert.findMany({
      where: {
        openKey: { not: null },
        ...(scope.productIds
          ? {
              productId: { in: scope.productIds },
              kind: { not: StockAlertKind.LEDGER_DRIFT },
            }
          : {}),
      },
    });
    const liveByKey = new Map(live.map((a) => [a.dedupeKey, a]));
    const result: RefreshResult = {
      created: 0,
      reopened: 0,
      escalated: 0,
      resolved: 0,
      open: 0,
    };
    const toNotify: string[] = [];

    for (const c of candidates.values()) {
      const snapshot = {
        quantity: c.quantity,
        threshold: c.threshold,
        expiryDate: c.expiryDate,
        lastSeenAt: now,
      };
      const current = liveByKey.get(c.dedupeKey);
      if (current) {
        const worse =
          SEVERITY_RANK[c.severity] > SEVERITY_RANK[current.severity];
        await this.prisma.stockAlert.update({
          where: { id: current.id },
          data: {
            ...snapshot,
            severity: c.severity,
            // Getting worse puts an acknowledged alert back in front of people.
            ...(worse ? { status: StockAlertStatus.OPEN } : {}),
          },
        });
        if (worse) {
          result.escalated++;
          toNotify.push(current.id);
        }
        continue;
      }

      // A condition that cleared and came straight back (stock hovering at
      // the threshold) reopens its old row without notifying again.
      const recent = await this.prisma.stockAlert.findFirst({
        where: {
          dedupeKey: c.dedupeKey,
          status: StockAlertStatus.RESOLVED,
          resolvedAt: { gte: new Date(now.getTime() - FLAP_WINDOW_MS) },
        },
        orderBy: { resolvedAt: 'desc' },
      });
      try {
        if (recent) {
          await this.prisma.stockAlert.update({
            where: { id: recent.id },
            data: {
              ...snapshot,
              severity: c.severity,
              status: StockAlertStatus.OPEN,
              openKey: c.dedupeKey,
              resolvedAt: null,
            },
          });
          result.reopened++;
        } else {
          const created = await this.prisma.stockAlert.create({
            data: {
              kind: c.kind,
              severity: c.severity,
              dedupeKey: c.dedupeKey,
              openKey: c.dedupeKey,
              productId: c.productId,
              warehouseId: c.warehouseId,
              batchId: c.batchId,
              ...snapshot,
              firstSeenAt: now,
            },
          });
          result.created++;
          toNotify.push(created.id);
        }
      } catch (err) {
        // Another request raised the same alert a moment ago: the unique
        // openKey kept it to one row, which is all that matters.
        if ((err as { code?: string }).code !== 'P2002') throw err;
      }
    }

    for (const a of live) {
      if (candidates.has(a.dedupeKey)) continue;
      await this.prisma.stockAlert.update({
        where: { id: a.id },
        data: {
          status: StockAlertStatus.RESOLVED,
          openKey: null,
          resolvedAt: now,
        },
      });
      result.resolved++;
    }

    result.open = await this.prisma.stockAlert.count({
      where: { status: StockAlertStatus.OPEN },
    });

    if (toNotify.length) {
      await this.notifyAlerts(toNotify).catch((err: unknown) =>
        this.logFailure(err),
      );
    }
    if (
      result.created ||
      result.reopened ||
      result.escalated ||
      result.resolved
    ) {
      const readers = await this.holders('stockAlerts.read');
      this.realtime.emitToUsers(
        readers.map((u) => u.id),
        'stock-alerts:changed',
        { open: result.open },
      );
    }
    return result;
  }

  /** Fire-and-forget refresh after a stock movement commits. */
  refreshAfterCommit(productIds: string[]) {
    const ids = [...new Set(productIds)].filter(Boolean);
    if (!ids.length) return;
    void this.refresh({ productIds: ids }).catch((err: unknown) =>
      this.logFailure(err),
    );
  }

  // --- recipients ---------------------------------------------------------

  /** Active users who hold a permission, with their branch. */
  private async holders(key: PermissionKey) {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, branchId: true, role: { select: { name: true } } },
    });
    const out: { id: string; branchId: string | null; role: RoleName }[] = [];
    for (const u of users) {
      if (await this.permissions.has({ sub: u.id, role: u.role.name }, key)) {
        out.push({ id: u.id, branchId: u.branchId, role: u.role.name });
      }
    }
    return out;
  }

  /**
   * Who hears about an alert: holders of stockAlerts.notify and of
   * procurement.write (the people who raise purchase orders, who are the ones
   * who must act on low or expired stock), limited to the warehouse's branch
   * when it has one (a user with no branch sees all). Senior management is
   * told of every alert, not just the severe ones: running out of a product
   * or holding expired stock is something the administrator must see.
   */
  static isRecipient(
    user: { branchId: string | null; role: RoleName },
    alert: { warehouseBranchId: string | null },
  ) {
    if (
      alert.warehouseBranchId &&
      user.branchId &&
      user.branchId !== alert.warehouseBranchId
    ) {
      return false;
    }
    return true;
  }

  /** Alert recipients: stock-alert subscribers plus whoever does purchasing. */
  private async recipients() {
    const [watchers, buyers] = await Promise.all([
      this.holders('stockAlerts.notify'),
      this.holders('procurement.write'),
    ]);
    const byId = new Map(watchers.map((u) => [u.id, u]));
    for (const u of buyers) byId.set(u.id, u);
    return [...byId.values()];
  }

  private async notifyAlerts(alertIds: string[]) {
    const [alerts, recipients] = await Promise.all([
      this.prisma.stockAlert.findMany({
        where: { id: { in: alertIds } },
        include: {
          product: { select: { nameEn: true, nameAr: true, unit: true } },
          warehouse: { select: { name: true, branchId: true } },
          batch: { select: { batchNo: true } },
        },
      }),
      this.recipients(),
    ]);
    for (const a of alerts) {
      const to = recipients.filter((u) =>
        StockAlertsService.isRecipient(u, {
          warehouseBranchId: a.warehouse?.branchId ?? null,
        }),
      );
      await this.notifications.notify(
        to.map((u) => u.id),
        {
          kind: NotificationKind.STOCK_ALERT,
          stockAlertId: a.id,
          href: `/stock-alerts?focus=${a.id}`,
          params: {
            alertKind: a.kind,
            severity: a.severity,
            productNameEn: a.product.nameEn,
            productNameAr: a.product.nameAr,
            unit: a.product.unit,
            warehouse: a.warehouse?.name ?? '',
            batch: a.batch?.batchNo ?? '',
            quantity: a.quantity?.toString() ?? '',
            threshold: a.threshold?.toString() ?? '',
            expiryDate: a.expiryDate?.toISOString() ?? '',
          },
        },
      );
    }
  }

  // --- sweeps -------------------------------------------------------------

  /**
   * At most once an hour across every process: a full refresh, the daily
   * digest when it is due, and the notification clean-up. Never awaited by
   * the request that triggered it.
   */
  maybeSweep(now = new Date()) {
    const hourKey = `stock-alerts:sweep:${now.toISOString().slice(0, 13)}`;
    void this.kv
      .incr(hourKey, 7200)
      .then(async (n) => {
        if (n !== 1) return;
        await this.sweep(now);
      })
      .catch((err: unknown) => this.logFailure(err));
  }

  /** The full sweep, also run by the cron endpoint. */
  async sweep(now = new Date()) {
    const result = await this.refresh({}, now);
    const digests = await this.maybeSendDigest(now).catch((err: unknown) => {
      this.logFailure(err);
      return 0;
    });
    const purged = await this.notifications.purgeOld(now).catch(() => 0);
    return { ...result, digests, purged };
  }

  /** The local hour and date in the company's time zone. */
  static localClock(now: Date, timeZone: string) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(now);
      const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
      return {
        date: `${get('year')}-${get('month')}-${get('day')}`,
        hour: Number(get('hour')) % 24,
      };
    } catch {
      return { date: now.toISOString().slice(0, 10), hour: now.getUTCHours() };
    }
  }

  /** Once a day, at or after the digest hour: one email per opted-in user. */
  async maybeSendDigest(now = new Date()): Promise<number> {
    if (!this.mail.isConfigured) return 0;
    const settings = await this.settings();
    if (settings.stockDigestHour === null) return 0;
    const clock = StockAlertsService.localClock(now, settings.timezone);
    if (clock.hour < settings.stockDigestHour) return 0;
    const dayKey = `stock-digest:${clock.date}`;
    if ((await this.kv.incr(dayKey, 172_800)) !== 1) return 0;

    const [users, alerts] = await Promise.all([
      this.prisma.user.findMany({
        where: { isActive: true, emailDigest: true },
        select: {
          id: true,
          email: true,
          fullName: true,
          branchId: true,
          role: { select: { name: true } },
        },
      }),
      this.prisma.stockAlert.findMany({
        where: { status: { in: LIVE } },
        orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
        include: {
          product: { select: { nameEn: true, nameAr: true, unit: true } },
          warehouse: { select: { name: true, branchId: true } },
          batch: { select: { batchNo: true } },
        },
      }),
    ]);
    if (!alerts.length) return 0;

    let sent = 0;
    for (const u of users) {
      const caller = { sub: u.id, role: u.role.name };
      const hears =
        (await this.permissions.has(caller, 'stockAlerts.notify')) ||
        (await this.permissions.has(caller, 'procurement.write'));
      if (!hears) continue;
      const mine = alerts.filter(
        (a) =>
          !a.warehouse?.branchId ||
          !u.branchId ||
          a.warehouse.branchId === u.branchId,
      );
      if (!mine.length) continue;
      try {
        await this.mail.sendStockDigest({
          to: u.email,
          fullName: u.fullName,
          groups: digestGroups(mine),
          appUrl: process.env.APP_URL ?? process.env.CORS_ORIGIN,
        });
        sent++;
      } catch (err) {
        // One bad address must not stop everyone else's digest.
        this.logger.warn(
          `Stock digest to ${u.email} failed: ${(err as Error).message}`,
        );
      }
    }
    return sent;
  }

  // --- the alert center ---------------------------------------------------

  async list(dto: StockAlertQueryDto) {
    const where: Prisma.StockAlertWhereInput = {
      ...(dto.status ? { status: dto.status } : {}),
      ...(dto.kind ? { kind: dto.kind } : {}),
      ...(dto.warehouseId ? { warehouseId: dto.warehouseId } : {}),
      ...(dto.productId ? { productId: dto.productId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.stockAlert.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        // MariaDB sorts an ENUM by declaration order, so desc is CRITICAL first.
        orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }, { id: 'asc' }],
        include: {
          product: {
            select: {
              id: true,
              code: true,
              nameEn: true,
              nameAr: true,
              unit: true,
            },
          },
          warehouse: { select: { id: true, code: true, name: true } },
          batch: { select: { id: true, batchNo: true } },
          acknowledgedBy: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.stockAlert.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async summary() {
    this.maybeSweep();
    const [byStatus, byKind, bySeverity] = await Promise.all([
      this.prisma.stockAlert.groupBy({
        by: ['status'],
        where: { status: { in: LIVE } },
        _count: { _all: true },
      }),
      this.prisma.stockAlert.groupBy({
        by: ['kind'],
        where: { status: { in: LIVE } },
        _count: { _all: true },
      }),
      this.prisma.stockAlert.groupBy({
        by: ['severity'],
        where: { status: { in: LIVE } },
        _count: { _all: true },
      }),
    ]);
    const statusCount = (st: StockAlertStatus) =>
      byStatus.find((r) => r.status === st)?._count._all ?? 0;
    return {
      open: statusCount(StockAlertStatus.OPEN),
      acknowledged: statusCount(StockAlertStatus.ACKNOWLEDGED),
      byKind: Object.fromEntries(
        Object.values(StockAlertKind).map((k) => [
          k,
          byKind.find((r) => r.kind === k)?._count._all ?? 0,
        ]),
      ) as Record<StockAlertKind, number>,
      bySeverity: Object.fromEntries(
        Object.values(SeverityLevel).map((s) => [
          s,
          bySeverity.find((r) => r.severity === s)?._count._all ?? 0,
        ]),
      ) as Record<SeverityLevel, number>,
    };
  }

  async acknowledge(
    id: string,
    dto: AcknowledgeStockAlertDto,
    user: JwtPayload,
  ) {
    const alert = await this.prisma.stockAlert.findUnique({ where: { id } });
    if (!alert) throw new NotFoundException('Stock alert not found');
    const r = await this.prisma.stockAlert.updateMany({
      where: { id, status: StockAlertStatus.OPEN },
      data: {
        status: StockAlertStatus.ACKNOWLEDGED,
        acknowledgedAt: new Date(),
        acknowledgedById: user.sub,
        acknowledgeNote: dto.note?.trim() || null,
      },
    });
    if (r.count === 0) {
      throw new BadRequestException('Only an open alert can be acknowledged');
    }
    // Everyone told about it has been answered, so their bell clears too.
    await this.prisma.notification.updateMany({
      where: { stockAlertId: id, readAt: null },
      data: { readAt: new Date() },
    });
    return this.prisma.stockAlert.findUnique({ where: { id } });
  }

  private logFailure(err: unknown) {
    this.logger.warn(
      `Stock alert evaluation failed: ${(err as Error)?.message ?? String(err)}`,
    );
  }
}

const KIND_TITLES: Record<StockAlertKind, { ar: string; en: string }> = {
  NEGATIVE_STOCK: { ar: 'رصيد سالب', en: 'Negative stock' },
  EXPIRED: { ar: 'منتهي الصلاحية', en: 'Expired stock' },
  LEDGER_DRIFT: {
    ar: 'اختلاف الرصيد عن السجل',
    en: 'Balance differs from the ledger',
  },
  LOW_STOCK: { ar: 'مخزون منخفض', en: 'Low stock' },
  WAREHOUSE_LOW_STOCK: {
    ar: 'مخزون منخفض في مخزن',
    en: 'Low stock in a warehouse',
  },
  EXPIRING: { ar: 'قارب على الانتهاء', en: 'Expiring soon' },
};

/** The digest body: one group per kind, most serious first. */
export function digestGroups(
  alerts: {
    kind: StockAlertKind;
    quantity: Prisma.Decimal | null;
    threshold: Prisma.Decimal | null;
    expiryDate: Date | null;
    product: { nameEn: string; nameAr: string; unit: string };
    warehouse: { name: string } | null;
    batch: { batchNo: string } | null;
  }[],
): StockDigestGroup[] {
  return (Object.keys(KIND_TITLES) as StockAlertKind[])
    .map((kind) => {
      const lines = alerts
        .filter((a) => a.kind === kind)
        .map((a) =>
          [
            `${a.product.nameAr} / ${a.product.nameEn}`,
            a.warehouse?.name,
            a.batch ? `#${a.batch.batchNo}` : null,
            a.quantity != null
              ? `${a.quantity.toString()} ${a.product.unit}`
              : null,
            a.threshold != null && kind !== StockAlertKind.NEGATIVE_STOCK
              ? `≤ ${a.threshold.toString()}`
              : null,
            a.expiryDate ? a.expiryDate.toISOString().slice(0, 10) : null,
          ]
            .filter(Boolean)
            .join(' · '),
        );
      return {
        titleAr: KIND_TITLES[kind].ar,
        titleEn: KIND_TITLES[kind].en,
        lines,
      };
    })
    .filter((g) => g.lines.length > 0);
}
