import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  PartialType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import {
  DeviceCondition,
  DevicePlacement,
  MonitoringDeviceType,
  SeverityLevel,
  VisitStatus,
  WorkOrderStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { pdfResponse } from '../pdf/pdf-response';
import { PdfModule } from '../pdf/pdf.module';
import { CompanyProfileService } from '../pdf/company-profile.service';
import {
  DEVICE_CODE,
  bulkCodes,
  coordinatePairProblem,
  readingProblem,
} from './device-rules';
import { deviceActivity } from './device-activity';
import { renderDeviceLabels } from './device-labels-pdf';

/**
 * Monitoring devices (manual §2 and §12: المصائد ومحطات الطعوم). A site's
 * bait stations and traps, each with a per-site code, a zone, an optional GPS
 * position, and one reading per visit. Readings are saved as the technician
 * walks the round, separately from completing the work order, so a
 * 100-device round is never lost to a closed dialog.
 */

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class CreateDeviceDto {
  @ApiProperty({ example: 'RBS-001' })
  @Transform(upper)
  @IsString()
  @Matches(DEVICE_CODE, {
    message: 'Use letters, digits, dot, dash or underscore',
  })
  code: string;
  @ApiProperty({ enum: MonitoringDeviceType })
  @IsEnum(MonitoringDeviceType)
  type: MonitoringDeviceType;
  @ApiPropertyOptional({ enum: DevicePlacement })
  @IsEnum(DevicePlacement)
  @IsOptional()
  placement?: DevicePlacement;
  @ApiPropertyOptional() @IsUUID() @IsOptional() areaId?: string | null;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  locationNote?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  @IsOptional()
  latitude?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  @IsOptional()
  longitude?: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5000)
  @IsOptional()
  locationAccuracyM?: number;
  @ApiPropertyOptional() @IsDateString() @IsOptional() installedAt?: string;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string;
}

export class UpdateDeviceDto extends PartialType(CreateDeviceDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

export class BulkCreateDevicesDto {
  @ApiProperty({ enum: MonitoringDeviceType })
  @IsEnum(MonitoringDeviceType)
  type: MonitoringDeviceType;
  @ApiProperty({ example: 'RBS' })
  @Transform(upper)
  @IsString()
  @Matches(/^[A-Z0-9._-]{0,16}$/)
  prefix: string;
  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99999)
  @IsOptional()
  start?: number;
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  count: number;
  @ApiPropertyOptional({ default: 3 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  @IsOptional()
  pad?: number;
  @ApiPropertyOptional({ enum: DevicePlacement })
  @IsEnum(DevicePlacement)
  @IsOptional()
  placement?: DevicePlacement;
  @ApiPropertyOptional() @IsUUID() @IsOptional() areaId?: string;
}

export class DeviceLocationDto {
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5000)
  @IsOptional()
  accuracyM?: number;
}

export class DeviceLabelsDto {
  @ApiProperty({ enum: ['ar', 'en'] }) @IsIn(['ar', 'en']) locale: 'ar' | 'en';
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  @IsOptional()
  deviceIds?: string[];
}

export class DeviceReadingDto {
  @ApiProperty() @IsUUID() deviceId: string;
  @ApiProperty({ enum: DeviceCondition })
  @IsEnum(DeviceCondition)
  condition: DeviceCondition;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  activity?: SeverityLevel | null;
  @ApiPropertyOptional() @IsUUID() @IsOptional() pestTypeId?: string | null;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  @IsOptional()
  catchCount?: number | null;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  baitConsumedPct?: number | null;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() baitReplaced?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() deviceReplaced?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() scanned?: boolean;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string | null;
}

export class SaveDeviceReadingsDto {
  @ApiProperty({ type: [DeviceReadingDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DeviceReadingDto)
  readings: DeviceReadingDto[];
}

type Tx = Prisma.TransactionClient;

const DEVICE_INCLUDE = {
  area: { select: { id: true, name: true, kind: true } },
} as const;

/** Hard cap on one site's device list: the map needs them all at once. */
const MAX_DEVICES = 2000;

@Injectable()
export class MonitoringDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  // --- devices ---------------------------------------------------------------

  private async site(siteId: string) {
    const site = await this.prisma.site.findUnique({
      where: { id: siteId },
      select: {
        id: true,
        name: true,
        city: true,
        latitude: true,
        longitude: true,
        customer: { select: { id: true, name: true } },
      },
    });
    if (!site) throw new NotFoundException('Site not found');
    return site;
  }

  private async assertAreaOnSite(siteId: string, areaId?: string | null) {
    if (!areaId) return;
    const area = await this.prisma.siteArea.findUnique({
      where: { id: areaId },
      select: { siteId: true },
    });
    if (!area || area.siteId !== siteId)
      throw new BadRequestException(
        'The selected area belongs to another site',
      );
  }

  private async device(siteId: string, deviceId: string) {
    const device = await this.prisma.monitoringDevice.findUnique({
      where: { id: deviceId },
      include: { ...DEVICE_INCLUDE, _count: { select: { readings: true } } },
    });
    if (!device || device.siteId !== siteId)
      throw new NotFoundException('Device not found');
    return device;
  }

  async list(
    siteId: string,
    filters: {
      active?: string;
      type?: string;
      areaId?: string;
      q?: string;
    } = {},
  ) {
    await this.site(siteId);
    const active = filters.active ?? 'true';
    const type = Object.values(MonitoringDeviceType).includes(
      filters.type as MonitoringDeviceType,
    )
      ? (filters.type as MonitoringDeviceType)
      : undefined;
    // MariaDB's utf8mb4_unicode_ci collation already makes `contains`
    // case-insensitive; Prisma's `mode` argument does not exist on MySQL.
    const q = filters.q?.trim();
    return this.prisma.monitoringDevice.findMany({
      where: {
        siteId,
        ...(active === 'all' ? {} : { isActive: active !== 'false' }),
        ...(type ? { type } : {}),
        ...(filters.areaId ? { areaId: filters.areaId } : {}),
        ...(q
          ? {
              OR: [
                { code: { contains: q } },
                { locationNote: { contains: q } },
              ],
            }
          : {}),
      },
      include: DEVICE_INCLUDE,
      orderBy: { code: 'asc' },
      take: MAX_DEVICES,
    });
  }

  async create(siteId: string, dto: CreateDeviceDto) {
    await this.site(siteId);
    await this.assertAreaOnSite(siteId, dto.areaId);
    const pair = coordinatePairProblem(dto.latitude, dto.longitude);
    if (pair) throw new BadRequestException(pair);
    await this.assertCodeFree(siteId, [dto.code]);
    const located = dto.latitude !== undefined && dto.latitude !== null;
    return this.prisma.monitoringDevice.create({
      data: {
        ...dto,
        siteId,
        installedAt: dto.installedAt ? new Date(dto.installedAt) : undefined,
        locatedAt: located ? new Date() : null,
      },
      include: DEVICE_INCLUDE,
    });
  }

  private async assertCodeFree(
    siteId: string,
    codes: string[],
    exceptId?: string,
  ) {
    const taken = await this.prisma.monitoringDevice.findMany({
      where: {
        siteId,
        code: { in: codes },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { code: true },
    });
    if (taken.length)
      throw new ConflictException(
        `Code already used at this site: ${taken.map((t) => t.code).join(', ')}`,
      );
  }

  async bulkCreate(siteId: string, dto: BulkCreateDevicesDto) {
    await this.site(siteId);
    await this.assertAreaOnSite(siteId, dto.areaId);
    const codes = bulkCodes(
      dto.prefix,
      dto.start ?? 1,
      dto.count,
      dto.pad ?? 3,
    );
    if (codes.some((c) => !DEVICE_CODE.test(c)))
      throw new BadRequestException('The prefix makes an invalid code');
    await this.assertCodeFree(siteId, codes);
    return this.prisma.$transaction(async (tx) => {
      await tx.monitoringDevice.createMany({
        data: codes.map((code) => ({
          siteId,
          code,
          type: dto.type,
          placement: dto.placement ?? DevicePlacement.INTERNAL,
          areaId: dto.areaId ?? null,
        })),
      });
      return tx.monitoringDevice.findMany({
        where: { siteId, code: { in: codes } },
        include: DEVICE_INCLUDE,
        orderBy: { code: 'asc' },
      });
    });
  }

  async update(siteId: string, deviceId: string, dto: UpdateDeviceDto) {
    const device = await this.device(siteId, deviceId);
    if (dto.areaId !== undefined)
      await this.assertAreaOnSite(siteId, dto.areaId);
    const lat = dto.latitude !== undefined ? dto.latitude : device.latitude;
    const lng = dto.longitude !== undefined ? dto.longitude : device.longitude;
    const pair = coordinatePairProblem(lat, lng);
    if (pair) throw new BadRequestException(pair);
    if (dto.code && dto.code !== device.code)
      await this.assertCodeFree(siteId, [dto.code], deviceId);
    const { isActive, installedAt, ...rest } = dto;
    const moved = dto.latitude !== undefined || dto.longitude !== undefined;
    return this.prisma.monitoringDevice.update({
      where: { id: deviceId },
      data: {
        ...rest,
        ...(installedAt ? { installedAt: new Date(installedAt) } : {}),
        ...(moved ? { locatedAt: new Date() } : {}),
        ...(isActive === undefined || isActive === device.isActive
          ? {}
          : { isActive, retiredAt: isActive ? null : new Date() }),
      },
      include: DEVICE_INCLUDE,
    });
  }

  /**
   * Pins a device at a GPS position. Supervisors and managers may do it any
   * time; a technician only at a site where they are on a job right now,
   * which is when they are standing next to the device.
   */
  async setLocation(
    siteId: string,
    deviceId: string,
    dto: DeviceLocationDto,
    user: JwtPayload,
  ) {
    await this.device(siteId, deviceId);
    if (!(await this.permissions.has(user, 'devices.manage'))) {
      const onSite = await this.prisma.visit.count({
        where: {
          siteId,
          technicianId: user.sub,
          status: VisitStatus.IN_PROGRESS,
        },
      });
      if (!onSite)
        throw new ForbiddenException(
          'Devices can be pinned only during a job at this site',
        );
    }
    return this.prisma.monitoringDevice.update({
      where: { id: deviceId },
      data: {
        latitude: dto.latitude,
        longitude: dto.longitude,
        locationAccuracyM: dto.accuracyM ?? null,
        locatedAt: new Date(),
      },
      include: DEVICE_INCLUDE,
    });
  }

  async clearLocation(siteId: string, deviceId: string) {
    await this.device(siteId, deviceId);
    return this.prisma.monitoringDevice.update({
      where: { id: deviceId },
      data: {
        latitude: null,
        longitude: null,
        locationAccuracyM: null,
        locatedAt: null,
      },
      include: DEVICE_INCLUDE,
    });
  }

  async remove(siteId: string, deviceId: string) {
    const device = await this.device(siteId, deviceId);
    if (device._count.readings)
      throw new BadRequestException(
        `This device has ${device._count.readings} readings; retire it instead`,
      );
    await this.prisma.monitoringDevice.delete({ where: { id: deviceId } });
    return { success: true };
  }

  async history(siteId: string, deviceId: string, take = 20) {
    await this.device(siteId, deviceId);
    const n = Number.isFinite(take)
      ? Math.min(Math.max(Math.trunc(take), 1), 100)
      : 20;
    return this.prisma.deviceReading.findMany({
      where: { deviceId },
      orderBy: { recordedAt: 'desc' },
      take: n,
      include: {
        pestType: { select: { id: true, nameEn: true, nameAr: true } },
        recordedBy: { select: { id: true, fullName: true } },
        workOrder: {
          select: {
            id: true,
            reference: true,
            visit: {
              select: {
                scheduledAt: true,
                technician: { select: { id: true, fullName: true } },
              },
            },
          },
        },
      },
    });
  }

  async labels(siteId: string, dto: DeviceLabelsDto, companyName: string) {
    const site = await this.site(siteId);
    const devices = await this.prisma.monitoringDevice.findMany({
      where: dto.deviceIds?.length
        ? { siteId, id: { in: dto.deviceIds } }
        : { siteId, isActive: true },
      include: { area: { select: { name: true } } },
      orderBy: { code: 'asc' },
      take: 500,
    });
    if (!devices.length)
      throw new BadRequestException('There are no devices to label');
    const pdf = await renderDeviceLabels({
      locale: dto.locale,
      siteName: site.name,
      customerName: site.customer.name,
      companyName,
      devices: devices.map((d) => ({
        id: d.id,
        code: d.code,
        type: d.type,
        placement: d.placement,
        areaName: d.area?.name ?? null,
      })),
    });
    return { pdf, name: `${site.name} QR labels` };
  }

  // --- the device round on a work order ---------------------------------------

  private async workOrder(workOrderId: string) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
      select: {
        id: true,
        reference: true,
        status: true,
        visit: {
          select: {
            siteId: true,
            technicianId: true,
            site: {
              select: { id: true, name: true, latitude: true, longitude: true },
            },
          },
        },
      },
    });
    if (!wo) throw new NotFoundException('Work order not found');
    return wo;
  }

  /** The same rule as completing the work order. */
  private async assertMayRecord(
    wo: Awaited<ReturnType<MonitoringDevicesService['workOrder']>>,
    user: JwtPayload,
  ) {
    if (
      wo.status === WorkOrderStatus.APPROVED ||
      wo.status === WorkOrderStatus.CLOSED
    )
      throw new BadRequestException('This work order is already closed');
    if (
      wo.visit.technicianId &&
      wo.visit.technicianId !== user.sub &&
      !(await this.permissions.has(user, 'workOrders.actForOthers'))
    )
      throw new ForbiddenException(
        'This work order belongs to another technician',
      );
  }

  async round(workOrderId: string) {
    const wo = await this.workOrder(workOrderId);
    const [devices, readings] = await Promise.all([
      this.prisma.monitoringDevice.findMany({
        where: {
          siteId: wo.visit.siteId,
          OR: [{ isActive: true }, { readings: { some: { workOrderId } } }],
        },
        include: DEVICE_INCLUDE,
        orderBy: { code: 'asc' },
        take: MAX_DEVICES,
      }),
      this.prisma.deviceReading.findMany({
        where: { workOrderId },
        include: {
          pestType: { select: { id: true, nameEn: true, nameAr: true } },
        },
      }),
    ]);
    const byDevice = new Map(readings.map((r) => [r.deviceId, r]));
    return {
      workOrder: { id: wo.id, reference: wo.reference, status: wo.status },
      site: wo.visit.site,
      progress: { total: devices.length, checked: readings.length },
      devices: devices.map((d) => ({
        ...d,
        reading: byDevice.get(d.id) ?? null,
      })),
    };
  }

  async saveReadings(
    workOrderId: string,
    dto: SaveDeviceReadingsDto,
    user: JwtPayload,
  ) {
    const wo = await this.workOrder(workOrderId);
    await this.assertMayRecord(wo, user);

    const ids = dto.readings.map((r) => r.deviceId);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('A device appears twice in the readings');
    const devices = await this.prisma.monitoringDevice.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        code: true,
        siteId: true,
        type: true,
        isActive: true,
        readings: { where: { workOrderId }, select: { id: true } },
      },
    });
    const byId = new Map(devices.map((d) => [d.id, d]));
    for (const r of dto.readings) {
      const d = byId.get(r.deviceId);
      if (!d || d.siteId !== wo.visit.siteId)
        throw new BadRequestException('A device is not installed at this site');
      if (!d.isActive && !d.readings.length)
        throw new BadRequestException(`Device ${d.code} is retired`);
      const problem = readingProblem(d.type, r);
      if (problem) throw new BadRequestException(`${d.code}: ${problem}`);
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const r of dto.readings) {
        const data = {
          condition: r.condition,
          activity: r.activity ?? null,
          pestTypeId: r.activity ? (r.pestTypeId ?? null) : null,
          catchCount: r.catchCount ?? null,
          baitConsumedPct: r.baitConsumedPct ?? null,
          baitReplaced: r.baitReplaced ?? false,
          deviceReplaced: r.deviceReplaced ?? false,
          scanned: r.scanned ?? false,
          notes: r.notes || null,
          recordedById: user.sub,
          recordedAt: now,
        };
        await tx.deviceReading.upsert({
          where: {
            workOrderId_deviceId: { workOrderId, deviceId: r.deviceId },
          },
          create: { ...data, workOrderId, deviceId: r.deviceId },
          update: data,
        });
      }
      await this.refreshSnapshots(tx, ids);
    });
    return this.progress(workOrderId, wo.visit.siteId);
  }

  async removeReading(workOrderId: string, deviceId: string, user: JwtPayload) {
    const wo = await this.workOrder(workOrderId);
    await this.assertMayRecord(wo, user);
    const reading = await this.prisma.deviceReading.findUnique({
      where: { workOrderId_deviceId: { workOrderId, deviceId } },
      select: { id: true },
    });
    if (!reading) throw new NotFoundException('Reading not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.deviceReading.delete({ where: { id: reading.id } });
      await this.refreshSnapshots(tx, [deviceId]);
    });
    return this.progress(workOrderId, wo.visit.siteId);
  }

  private async progress(workOrderId: string, siteId: string) {
    const [total, checked] = await Promise.all([
      this.prisma.monitoringDevice.count({
        where: {
          siteId,
          OR: [{ isActive: true }, { readings: { some: { workOrderId } } }],
        },
      }),
      this.prisma.deviceReading.count({ where: { workOrderId } }),
    ]);
    return { total, checked };
  }

  /**
   * Re-derives each device's latest-reading snapshot from its history. Every
   * write or removal of a reading calls this in the same transaction, or the
   * map's colours drift from the record.
   */
  async refreshSnapshots(tx: Tx, deviceIds: string[]) {
    for (const id of new Set(deviceIds)) {
      const latest = await tx.deviceReading.findFirst({
        where: { deviceId: id },
        orderBy: { recordedAt: 'desc' },
        select: { recordedAt: true, condition: true, activity: true },
      });
      await tx.monitoringDevice.update({
        where: { id },
        data: {
          lastReadingAt: latest?.recordedAt ?? null,
          lastCondition: latest?.condition ?? null,
          lastActivity: latest?.activity ?? null,
        },
      });
    }
  }

  // --- report -----------------------------------------------------------------

  /** تقرير نشاط أجهزة المراقبة (§17): device activity at one site. */
  async activityReport(siteId: string, from?: string, to?: string) {
    const site = await this.site(siteId);
    const end = to && !Number.isNaN(Date.parse(to)) ? new Date(to) : new Date();
    const start =
      from && !Number.isNaN(Date.parse(from))
        ? new Date(from)
        : new Date(end.getTime() - 90 * 86_400_000);
    // A bare date as "to" means the whole of that day.
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) end.setUTCHours(23, 59, 59, 999);
    const [devices, readings] = await Promise.all([
      this.prisma.monitoringDevice.findMany({
        where: {
          siteId,
          OR: [
            { isActive: true },
            { readings: { some: { recordedAt: { gte: start, lte: end } } } },
          ],
        },
        select: {
          id: true,
          code: true,
          type: true,
          isActive: true,
          area: { select: { id: true, name: true } },
        },
        take: MAX_DEVICES,
      }),
      this.prisma.deviceReading.findMany({
        where: { device: { siteId }, recordedAt: { gte: start, lte: end } },
        select: {
          deviceId: true,
          condition: true,
          activity: true,
          catchCount: true,
          baitConsumedPct: true,
          baitReplaced: true,
          recordedAt: true,
          workOrder: {
            select: {
              id: true,
              reference: true,
              visit: { select: { scheduledAt: true } },
            },
          },
        },
        take: 20_000,
      }),
    ]);
    return {
      site,
      window: { from: start, to: end },
      ...deviceActivity(devices, readings),
    };
  }
}

@ApiTags('monitoring-devices')
@ApiBearerAuth()
@Controller('sites/:siteId/devices')
export class SiteDevicesController {
  constructor(
    private readonly service: MonitoringDevicesService,
    private readonly company: CompanyProfileService,
  ) {}

  @RequirePermission('devices.read')
  @Get()
  @ApiOperation({
    summary: "A site's monitoring devices, for the list and map (§12)",
  })
  list(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query('active') active?: string,
    @Query('type') type?: string,
    @Query('areaId') areaId?: string,
    @Query('q') q?: string,
  ) {
    return this.service.list(siteId, { active, type, areaId, q });
  }

  @RequirePermission('devices.manage')
  @Post()
  create(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: CreateDeviceDto,
  ) {
    return this.service.create(siteId, dto);
  }

  @RequirePermission('devices.manage')
  @Post('bulk')
  @ApiOperation({ summary: 'Install a numbered run of devices (RBS-001 …)' })
  bulk(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: BulkCreateDevicesDto,
  ) {
    return this.service.bulkCreate(siteId, dto);
  }

  @RequirePermission('devices.manage')
  @RateLimit(20, 60)
  @Post('labels')
  @ApiOperation({ summary: 'QR label sheet (A4, 3 × 8) for the devices' })
  async labels(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Body() dto: DeviceLabelsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const profile = await this.company.get();
    const { pdf, name } = await this.service.labels(
      siteId,
      dto,
      dto.locale === 'ar' ? profile.nameAr : profile.nameEn,
    );
    return pdfResponse(res, pdf, name);
  }

  @RequirePermission('devices.manage')
  @Patch(':deviceId')
  update(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Body() dto: UpdateDeviceDto,
  ) {
    return this.service.update(siteId, deviceId, dto);
  }

  @RequirePermission('devices.place')
  @Put(':deviceId/location')
  @ApiOperation({ summary: 'Pin a device at a GPS position' })
  setLocation(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Body() dto: DeviceLocationDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.setLocation(siteId, deviceId, dto, user);
  }

  @RequirePermission('devices.manage')
  @Delete(':deviceId/location')
  clearLocation(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    return this.service.clearLocation(siteId, deviceId);
  }

  @RequirePermission('devices.manage')
  @Delete(':deviceId')
  remove(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
  ) {
    return this.service.remove(siteId, deviceId);
  }

  @RequirePermission('devices.read')
  @Get(':deviceId/readings')
  history(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Query('take') take?: string,
  ) {
    return this.service.history(siteId, deviceId, take ? Number(take) : 20);
  }
}

@ApiTags('monitoring-devices')
@ApiBearerAuth()
@Controller()
export class DeviceReadingsController {
  constructor(private readonly service: MonitoringDevicesService) {}

  @RequirePermission('devices.read')
  @Get('work-orders/:workOrderId/device-readings')
  @ApiOperation({
    summary: "The device round for a work order, with this visit's readings",
  })
  round(@Param('workOrderId', ParseUUIDPipe) workOrderId: string) {
    return this.service.round(workOrderId);
  }

  @RequirePermission('devices.recordReadings')
  @Put('work-orders/:workOrderId/device-readings')
  @ApiOperation({
    summary: 'Save device readings as the round goes (1–200 at a time)',
  })
  save(
    @Param('workOrderId', ParseUUIDPipe) workOrderId: string,
    @Body() dto: SaveDeviceReadingsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.saveReadings(workOrderId, dto, user);
  }

  @RequirePermission('devices.recordReadings')
  @Delete('work-orders/:workOrderId/device-readings/:deviceId')
  removeReading(
    @Param('workOrderId', ParseUUIDPipe) workOrderId: string,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.removeReading(workOrderId, deviceId, user);
  }

  @RequirePermission('reports.deviceActivity')
  @Get('reports/device-activity/:siteId')
  @ApiOperation({ summary: 'Device activity at a site over a window (§17)' })
  activity(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.activityReport(siteId, from, to);
  }
}

@Module({
  imports: [PdfModule],
  controllers: [SiteDevicesController, DeviceReadingsController],
  providers: [MonitoringDevicesService],
  exports: [MonitoringDevicesService],
})
export class MonitoringDevicesModule {}
