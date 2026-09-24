import {
  Body,
  Controller,
  Get,
  Global,
  Injectable,
  Logger,
  Module,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { Prisma } from '../../generated/prisma/client';
import { NotificationKind } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AnyAuthenticated } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';

export class NotificationListDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Only unread notifications' })
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  unread?: boolean;
}

export class NotificationPreferencesDto {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() emailDigest?: boolean;
}

export interface NotifyInput {
  kind: NotificationKind;
  params?: Prisma.InputJsonValue;
  href?: string;
  stockAlertId?: string;
}

const READ_RETENTION_DAYS = 90;

/**
 * The in-app inbox behind the header bell. Any module can notify a set of
 * users; the text is rendered in the browser from the kind and params, so it
 * follows the reader's locale. New rows are pushed over the realtime gateway
 * as a refetch hint, and the bell polls as a fallback.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  /** Work that piggybacks on the bell's poll (the hourly stock sweep). */
  private readonly pollHooks: (() => void)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  onPoll(hook: () => void) {
    this.pollHooks.push(hook);
  }

  async notify(userIds: readonly string[], input: NotifyInput) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return 0;
    const createdAt = new Date();
    await this.prisma.notification.createMany({
      data: ids.map((userId) => ({
        userId,
        kind: input.kind,
        params: input.params ?? Prisma.JsonNull,
        href: input.href ?? null,
        stockAlertId: input.stockAlertId ?? null,
        createdAt,
      })),
    });
    this.realtime.emitToUsers(ids, 'notification:new', {
      kind: input.kind,
      params: input.params ?? null,
      href: input.href ?? null,
      createdAt,
    });
    return ids.length;
  }

  async list(userId: string, dto: NotificationListDto) {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(dto.unread ? { readAt: null } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
      this.prisma.notification.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async unreadCount(userId: string) {
    for (const hook of this.pollHooks) {
      try {
        hook();
      } catch (err) {
        this.logger.warn(`Poll hook failed: ${(err as Error).message}`);
      }
    }
    const count = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { count };
  }

  /** Scoped to the caller: nobody can mark someone else's notification. */
  async markRead(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: r.count };
  }

  async markAllRead(userId: string) {
    const r = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: r.count };
  }

  async getPreferences(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { emailDigest: true },
    });
    return { emailDigest: u?.emailDigest ?? false };
  }

  async setPreferences(userId: string, dto: NotificationPreferencesDto) {
    const u = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.emailDigest !== undefined
          ? { emailDigest: dto.emailDigest }
          : {}),
      },
      select: { emailDigest: true },
    });
    return { emailDigest: u.emailDigest };
  }

  /** Read notifications older than the retention window go. */
  async purgeOld(now = new Date()) {
    const before = new Date(now.getTime() - READ_RETENTION_DAYS * 86_400_000);
    const r = await this.prisma.notification.deleteMany({
      where: { readAt: { not: null, lt: before } },
    });
    return r.count;
  }
}

// Every route is the caller's own inbox, so any signed-in user may use it.
@ApiTags('notifications')
@ApiBearerAuth()
@AnyAuthenticated()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My notifications, newest first' })
  list(@Query() dto: NotificationListDto, @CurrentUser() user: JwtPayload) {
    return this.service.list(user.sub, dto);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: JwtPayload) {
    return this.service.unreadCount(user.sub);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: JwtPayload) {
    return this.service.getPreferences(user.sub);
  }

  @Patch('preferences')
  setPreferences(
    @Body() dto: NotificationPreferencesDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.setPreferences(user.sub, dto);
  }

  // Declared before :id/read so "read-all" is not taken for an id.
  @Patch('read-all')
  markAllRead(@CurrentUser() user: JwtPayload) {
    return this.service.markAllRead(user.sub);
  }

  @Patch(':id/read')
  markRead(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.service.markRead(user.sub, id);
  }
}

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
