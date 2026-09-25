import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { STAFF_ONLY } from '../auth/staff-only';
import { AnyAuthenticated } from '../permissions/require-permission.decorator';
import { RoleName } from '../../generated/prisma/enums';
import { PdfModule } from '../pdf/pdf.module';
import { CompanyProfileService } from '../pdf/company-profile.service';
import { PermissionsService } from '../permissions/permissions.service';

// Lookup lists every form needs (pest types, services, teams, technicians).
// Readable by any authenticated user — a technician filling in findings needs
// the pest list as much as a manager does.
@Injectable()
export class ReferenceDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * People a lead can be assigned to or a target set for: whoever holds
   * leads.write (marketing and sales by default), after exceptions.
   */
  async marketers() {
    const users = await this.prisma.user.findMany({
      where: { isActive: true },
      select: {
        id: true,
        fullName: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
    });
    const allowed = await Promise.all(
      users.map((u) =>
        this.permissions.has({ sub: u.id, role: u.role.name }, 'leads.write'),
      ),
    );
    return users.filter((_, i) => allowed[i]);
  }

  pestTypes() {
    return this.prisma.pestType.findMany({ orderBy: { nameEn: 'asc' } });
  }

  serviceTypes() {
    return this.prisma.serviceType.findMany({
      where: { isActive: true },
      orderBy: { nameEn: 'asc' },
    });
  }

  teams() {
    return this.prisma.team.findMany({
      where: { isActive: true },
      include: {
        members: {
          include: { user: { select: { id: true, fullName: true } } },
        },
      },
    });
  }

  technicians() {
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        role: { name: { in: [RoleName.TECHNICIAN, RoleName.SUPERVISOR] } },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
    });
  }

  /**
   * Anyone who can own a non-conformance or a corrective action: every
   * active user, whatever their role (a CAPA can land on the warehouse). No
   * email: this list is open to every signed-in user.
   */
  qualityOwners() {
    return this.prisma.user.findMany({
      where: { isActive: true, ...STAFF_ONLY },
      select: { id: true, fullName: true, role: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
    });
  }

  complaintAssignees() {
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        role: {
          name: {
            in: [
              RoleName.SENIOR_MANAGEMENT,
              RoleName.OPERATIONS_MANAGER,
              RoleName.SUPERVISOR,
              RoleName.QUALITY_OFFICER,
            ],
          },
        },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: { select: { name: true } },
      },
      orderBy: { fullName: 'asc' },
    });
  }
}

@ApiTags('reference-data')
@ApiBearerAuth()
// Lookup lists every screen needs, open to any signed-in user.
@AnyAuthenticated()
@Controller('reference-data')
export class ReferenceDataController {
  constructor(
    private readonly service: ReferenceDataService,
    private readonly company: CompanyProfileService,
  ) {}

  // The letterhead a printed document carries: the same profile the PDFs
  // use (setup wizard first, COMPANY_* env as the fallback), so the printed
  // page and the PDF never disagree.
  @Get('company')
  @ApiOperation({ summary: 'The company profile for printed documents' })
  companyProfile() {
    return this.company.get();
  }

  @Get('pest-types')
  @ApiOperation({ summary: 'Pest catalogue (bilingual)' })
  pestTypes() {
    return this.service.pestTypes();
  }

  @Get('service-types')
  @ApiOperation({ summary: 'Service catalogue covering the IPM methods in §6' })
  serviceTypes() {
    return this.service.serviceTypes();
  }

  @Get('teams')
  teams() {
    return this.service.teams();
  }

  @Get('technicians')
  technicians() {
    return this.service.technicians();
  }

  @Get('marketers')
  @ApiOperation({ summary: 'People who work leads (assignees, targets)' })
  marketers() {
    return this.service.marketers();
  }

  @Get('quality-owners')
  @ApiOperation({ summary: 'Active users who can own an NCR or a CAPA' })
  qualityOwners() {
    return this.service.qualityOwners();
  }

  @Get('complaint-assignees')
  complaintAssignees() {
    return this.service.complaintAssignees();
  }
}

@Module({
  imports: [PdfModule],
  controllers: [ReferenceDataController],
  providers: [ReferenceDataService],
})
export class ReferenceDataModule {}
