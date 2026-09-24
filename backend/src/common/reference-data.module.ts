import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { AnyAuthenticated } from '../permissions/require-permission.decorator';
import { RoleName } from '../../generated/prisma/enums';

// Lookup lists every form needs (pest types, services, teams, technicians).
// Readable by any authenticated user — a technician filling in findings needs
// the pest list as much as a manager does.
@Injectable()
export class ReferenceDataService {
  constructor(private readonly prisma: PrismaService) {}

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
  constructor(private readonly service: ReferenceDataService) {}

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

  @Get('complaint-assignees')
  complaintAssignees() {
    return this.service.complaintAssignees();
  }
}

@Module({
  controllers: [ReferenceDataController],
  providers: [ReferenceDataService],
})
export class ReferenceDataModule {}
