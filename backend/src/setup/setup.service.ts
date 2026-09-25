import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { RoleName } from '../../generated/prisma/enums';
import { CompleteSetupDto } from './dto/complete-setup.dto';
import { PermissionsService } from '../permissions/permissions.service';

// Every role the app knows about, so the first admin's own role picker
// (staff management) is never empty and every RBAC path is reachable from a
// fresh install without a second migration step.
const ALL_ROLES: RoleName[] = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
  RoleName.SUPERVISOR,
  RoleName.TECHNICIAN,
  RoleName.WAREHOUSE,
  RoleName.FINANCE,
  RoleName.QUALITY_OFFICER,
  RoleName.MARKETING,
  // The customer portal login; created here so the first portal invite does
  // not fail for want of a role row.
  RoleName.CUSTOMER,
];

/**
 * Runs once, on the first boot of a fresh install.
 *
 * Whether the wizard has already run is read from the database, not a flag
 * file or an env var — a shared-hosting deploy has no persistent disk
 * outside what's in the database anyway, and re-reading the source of truth
 * means a half-finished setup (company saved, browser closed before the
 * admin step) is resumable rather than stuck.
 */
@Injectable()
export class SetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async isConfigured(): Promise<boolean> {
    const company = await this.prisma.companySettings.findUnique({
      where: { id: 'singleton' },
    });
    return company !== null;
  }

  async complete(dto: CompleteSetupDto) {
    if (await this.isConfigured()) {
      throw new ConflictException(
        'Setup has already run. Use the settings screens to make changes.',
      );
    }

    for (const name of ALL_ROLES) {
      await this.prisma.role.upsert({
        where: { name },
        update: {},
        create: { name },
      });
    }

    // Writes the catalogue and every role's default grants now, so the first
    // administrator's Roles & permissions screen is populated immediately.
    await this.permissions.ensureSynced();

    const adminRole = await this.prisma.role.findUnique({
      where: { name: RoleName.SENIOR_MANAGEMENT },
    });
    if (!adminRole) {
      // Cannot happen — just upserted it above — but a thrown 500 here beats
      // a null-reference crash three lines down if it somehow did.
      throw new InternalServerErrorException('Failed to provision roles');
    }

    const passwordHash = await bcrypt.hash(dto.admin.password, 12);

    // Wrapped in one transaction: a failure between the two writes must not
    // leave a CompanySettings row with no admin able to sign in and finish
    // configuring anything.
    await this.prisma.$transaction([
      this.prisma.companySettings.create({
        data: { id: 'singleton', ...dto.company },
      }),
      this.prisma.user.create({
        data: {
          email: dto.admin.email,
          fullName: dto.admin.fullName,
          passwordHash,
          roleId: adminRole.id,
        },
      }),
    ]);

    return { success: true };
  }
}
