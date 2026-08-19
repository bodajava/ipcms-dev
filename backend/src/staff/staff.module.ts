import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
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
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CredentialKind, RoleName } from '../../generated/prisma/enums';

export class CreateCredentialDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({ enum: CredentialKind })
  @IsEnum(CredentialKind)
  kind: CredentialKind;
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty() @IsDateString() issuedOn: string;
  @ApiPropertyOptional() @IsString() @IsOptional() issuer?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiresOn?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() reference?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() notes?: string;
}

@Injectable()
export class StaffService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Everyone, with their credentials and whether each one still stands.
   *
   * Expiry is computed here rather than stored, because "expired" is a fact
   * about today, not about the row. A credential with no expiry date does not
   * expire — that is different from one whose date has passed, and the two
   * must not collapse into the same flag.
   */
  async staff() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: { select: { name: true } },
        credentials: { orderBy: { expiresOn: 'asc' } },
      },
    });

    const now = new Date();
    const soon = new Date(now.getTime() + 60 * 86_400_000);

    return users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      role: u.role.name,
      credentials: u.credentials.map((c) => ({
        ...c,
        expired: c.expiresOn ? c.expiresOn < now : false,
        expiringSoon: c.expiresOn
          ? c.expiresOn >= now && c.expiresOn <= soon
          : false,
      })),
    }));
  }

  /**
   * §13's operational question: who cannot be sent to a job today.
   *
   * A licensed trade treats an expired pesticide licence as a person who must
   * not be dispatched, not as missing paperwork, so this is a list of people
   * rather than a list of documents.
   */
  async expiringCredentials(withinDays = 60) {
    const now = new Date();
    const horizon = new Date(now.getTime() + withinDays * 86_400_000);

    const rows = await this.prisma.staffCredential.findMany({
      where: { expiresOn: { not: null, lte: horizon } },
      orderBy: { expiresOn: 'asc' },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            role: { select: { name: true } },
          },
        },
      },
    });

    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      issuer: c.issuer,
      expiresOn: c.expiresOn,
      expired: c.expiresOn ? c.expiresOn < now : false,
      user: {
        id: c.user.id,
        fullName: c.user.fullName,
        role: c.user.role.name,
      },
    }));
  }

  async addCredential(dto: CreateCredentialDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
    });
    if (!user) throw new NotFoundException('User not found');

    const { issuedOn, expiresOn, ...rest } = dto;
    return this.prisma.staffCredential.create({
      data: {
        ...rest,
        issuedOn: new Date(issuedOn),
        expiresOn: expiresOn ? new Date(expiresOn) : null,
      },
    });
  }

  async removeCredential(id: string) {
    const credential = await this.prisma.staffCredential.findUnique({
      where: { id },
    });
    if (!credential) throw new NotFoundException('Credential not found');
    await this.prisma.staffCredential.delete({ where: { id } });
    return { success: true };
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SUPERVISOR,
  RoleName.QUALITY_OFFICER,
];
const WRITE = [RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER];

@ApiTags('staff')
@ApiBearerAuth()
@Controller('staff')
export class StaffController {
  constructor(private readonly service: StaffService) {}

  @Roles(...READ)
  @Get()
  @ApiOperation({ summary: 'Staff with their training and certificates (§13)' })
  staff() {
    return this.service.staff();
  }

  @Roles(...READ)
  @Get('expiring-credentials')
  @ApiOperation({ summary: 'Credentials lapsed or lapsing soon (§13)' })
  expiring(@Query('withinDays') withinDays?: string) {
    return this.service.expiringCredentials(
      withinDays ? Number(withinDays) : 60,
    );
  }

  @Roles(...WRITE)
  @Post('credentials')
  addCredential(@Body() dto: CreateCredentialDto) {
    return this.service.addCredential(dto);
  }

  @Roles(...WRITE)
  @Delete('credentials/:id')
  removeCredential(@Param('id') id: string) {
    return this.service.removeCredential(id);
  }
}

@Module({
  controllers: [StaffController],
  providers: [StaffService],
})
export class StaffModule {}
