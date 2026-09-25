import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { RoleName } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { MIN_PASSWORD_LENGTH } from '../auth/dto/manage-users.dto';
import type { JwtPayload } from '../auth/jwt-payload.interface';

export class InvitePortalUserDto {
  /** The contact the login is for; name and email default from it. */
  @ApiPropertyOptional() @IsUUID() @IsOptional() contactId?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() email?: string;
  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @IsOptional()
  fullName?: string;
  @ApiProperty({ minLength: MIN_PASSWORD_LENGTH })
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  @MaxLength(128)
  password: string;
}

export class UpdatePortalUserDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}

/**
 * Who at a customer may sign in to the portal. Logins are issued here, from
 * the customer file, never from the staff accounts screen, so every portal
 * account is tied to exactly one customer from the moment it exists.
 */
@Injectable()
export class PortalAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private async customerOrThrow(customerId: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
  }

  async list(customerId: string) {
    await this.customerOrThrow(customerId);
    return this.prisma.user.findMany({
      where: { customerId, role: { name: RoleName.CUSTOMER } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        customerContactId: true,
      },
    });
  }

  async invite(
    customerId: string,
    dto: InvitePortalUserDto,
    actor: JwtPayload,
  ) {
    await this.customerOrThrow(customerId);
    let email = dto.email;
    let fullName = dto.fullName;
    if (dto.contactId) {
      const contact = await this.prisma.customerContact.findFirst({
        where: { id: dto.contactId, customerId },
        select: {
          name: true,
          email: true,
          portalUser: { select: { id: true } },
        },
      });
      if (!contact) throw new NotFoundException('Contact not found');
      if (contact.portalUser)
        throw new BadRequestException('This contact already has portal access');
      email ??= contact.email ?? undefined;
      fullName ??= contact.name;
    }
    if (!email) throw new BadRequestException('An email address is required');
    if (!fullName) throw new BadRequestException('A name is required');

    // Defensive: an install that predates the portal may lack the role row.
    await this.prisma.role.upsert({
      where: { name: RoleName.CUSTOMER },
      update: {},
      create: { name: RoleName.CUSTOMER },
    });
    return this.auth.createUser(
      {
        email: email.toLowerCase(),
        fullName,
        role: RoleName.CUSTOMER,
        password: dto.password,
      },
      actor.role,
      { customerId, customerContactId: dto.contactId },
    );
  }

  async setActive(
    customerId: string,
    userId: string,
    dto: UpdatePortalUserDto,
    actor: JwtPayload,
  ) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, customerId, role: { name: RoleName.CUSTOMER } },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Portal user not found');
    // updateUser revokes the refresh tokens on deactivation.
    return this.auth.updateUser(
      actor.sub,
      userId,
      { isActive: dto.isActive },
      actor.role,
    );
  }
}
