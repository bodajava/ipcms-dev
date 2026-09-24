/**
 * Granular permissions (نظام الصلاحيات).
 *
 * HOW ACCESS WORKS
 *   Every route declares what it needs:
 *     @RequirePermission('invoices.recordPayment')   caller must hold the key
 *     @AnyAuthenticated()                             any signed-in user, on purpose
 *     @Public()                                       no sign-in at all
 *   PermissionsGuard (registered globally in AuthModule) resolves the caller's
 *   effective set = (their role's grants ∪ their ALLOW exceptions) − their DENY
 *   exceptions. SENIOR_MANAGEMENT holds every key and cannot be edited. The
 *   role grants start from the defaults in permission-catalogue.ts and are
 *   then edited by an administrator on the Roles & permissions screen.
 *
 *   The legacy `@Roles(...)` decorator still works (the guard falls back to
 *   the old role check when a route has no @RequirePermission), but such a
 *   route cannot be changed from the screen and permission-coverage.spec.ts
 *   rejects it. Use permissions for anything new.
 *
 * ADDING PERMISSIONS FOR A NEW MODULE (e.g. marketing)
 *   1. Create src/marketing/marketing.permissions.ts (plain TS, no Nest):
 *        export const MARKETING_PERMISSIONS = definePermissions('marketing', {
 *          read:  [RoleName.OPERATIONS_MANAGER, RoleName.MARKETING, RoleName.SALES],
 *          write: [RoleName.OPERATIONS_MANAGER, RoleName.MARKETING],
 *        });
 *      and add MARKETING_PERMISSIONS to PERMISSION_MODULES in
 *      permission-catalogue.ts. Listed roles are the defaults; never list
 *      SENIOR_MANAGEMENT. Wrap an action in `{ roles, adminOnly: true }` only
 *      if holding it would let someone escalate their own rights.
 *   2. Decorate the routes: @RequirePermission('marketing.write') @Post(...).
 *      For a rule inside business logic (acting on someone else's record,
 *      filtering what a search returns), inject PermissionsService (global)
 *      and call `await this.permissions.has(user, 'marketing.manageAll')`.
 *   3. Frontend: add the keys to PERMISSION_KEYS in
 *      frontend/src/lib/permissions.ts, gate controls with `can(user, key)`,
 *      gate the nav item in frontend/src/lib/navigation.ts, and add labels in
 *      BOTH frontend/messages/en.json and ar.json under
 *      `permissions.modules.<module>` and `permissions.actions.<module>.<action>`.
 *      permission-catalogue.spec.ts fails until the mirror and labels exist.
 *   On the next boot the keys are inserted into `Permission` and their default
 *   roles granted, including on installs whose matrix was already edited.
 */
import {
  Body,
  Controller,
  Get,
  Global,
  HttpCode,
  Module,
  Param,
  ParseEnumPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PermissionEffect, RoleName } from '../../generated/prisma/enums';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { PermissionsService } from './permissions.service';
import { PermissionsGuard } from './permissions.guard';
import { RequirePermission } from './require-permission.decorator';

export class UpdateRolePermissionsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  permissions: string[];
}

export class PermissionOverrideDto {
  @ApiProperty() @IsString() @MaxLength(64) permission: string;
  @ApiProperty({ enum: PermissionEffect })
  @IsEnum(PermissionEffect)
  effect: PermissionEffect;
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(191)
  @IsOptional()
  reason?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiresAt?: string;
}

export class UpdateUserOverridesDto {
  @ApiProperty({ type: [PermissionOverrideDto] })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PermissionOverrideDto)
  overrides: PermissionOverrideDto[];
}

const roleParam = new ParseEnumPipe(RoleName);

@ApiTags('permissions')
@ApiBearerAuth()
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly service: PermissionsService) {}

  @RequirePermission('permissions.manage')
  @Get('catalogue')
  @ApiOperation({ summary: 'Every permission the application can grant' })
  catalogue() {
    return this.service.catalogue();
  }

  @RequirePermission('permissions.manage')
  @Get('roles')
  @ApiOperation({ summary: 'The role × permission matrix' })
  roles() {
    return this.service.listRoles();
  }

  @RequirePermission('permissions.manage')
  @Put('roles/:role')
  @ApiOperation({ summary: "Replaces one role's grants" })
  setRole(
    @Param('role', roleParam) role: RoleName,
    @Body() dto: UpdateRolePermissionsDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.setRolePermissions(user, role, dto.permissions);
  }

  @RequirePermission('permissions.manage')
  @Post('roles/:role/reset')
  @HttpCode(200)
  @ApiOperation({ summary: "Restores one role's default grants" })
  resetRole(
    @Param('role', roleParam) role: RoleName,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.resetRole(user, role);
  }

  @RequirePermission('permissions.manage')
  @Get('users/:userId')
  @ApiOperation({
    summary: "A user's role grants, exceptions and effective permissions",
  })
  user(@Param('userId') userId: string) {
    return this.service.getUserPermissions(userId);
  }

  @RequirePermission('permissions.manage')
  @Put('users/:userId/overrides')
  @ApiOperation({ summary: "Replaces a user's permission exceptions" })
  setOverrides(
    @Param('userId') userId: string,
    @Body() dto: UpdateUserOverridesDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.setUserOverrides(user, userId, dto.overrides);
  }
}

@Global()
@Module({
  controllers: [PermissionsController],
  providers: [PermissionsService, PermissionsGuard],
  exports: [PermissionsService, PermissionsGuard],
})
export class PermissionsModule {}
