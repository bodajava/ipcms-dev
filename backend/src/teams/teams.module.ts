import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';

export class CreateTeamDto {
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional() @IsString() @MinLength(2) @IsOptional() name?: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class AddMemberDto {
  @ApiProperty() @IsUUID() userId: string;
}

@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.team.findMany({
      orderBy: { name: 'asc' },
      include: {
        branch: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
        members: {
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                email: true,
                role: { select: { name: true } },
              },
            },
          },
        },
        _count: { select: { visits: true } },
      },
    });
  }

  async findOne(id: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      include: {
        branch: true,
        members: {
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                email: true,
                role: { select: { name: true } },
              },
            },
          },
        },
        visits: { orderBy: { scheduledAt: 'desc' }, take: 20 },
      },
    });
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  create(dto: CreateTeamDto) {
    return this.prisma.team.create({ data: dto });
  }

  async update(id: string, dto: UpdateTeamDto) {
    await this.findOne(id);
    return this.prisma.team.update({ where: { id }, data: dto });
  }

  async addMember(teamId: string, dto: AddMemberDto) {
    const team = await this.findOne(teamId);
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      include: { role: true },
    });
    if (!user) throw new NotFoundException('User not found');

    // A team is field staff. Putting finance or sales on one would put them
    // in the technician assignment lists, so it is refused here.
    const fieldRoles: RoleName[] = [
      RoleName.TECHNICIAN,
      RoleName.SUPERVISOR,
      RoleName.OPERATIONS_MANAGER,
    ];
    if (!fieldRoles.includes(user.role.name)) {
      throw new BadRequestException(
        `${user.role.name} is not a field role and cannot join a team`,
      );
    }
    if (team.branchId && user.branchId !== team.branchId) {
      throw new BadRequestException(
        'Assign the person to the same branch before adding them to this team',
      );
    }

    const existing = await this.prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId: dto.userId } },
    });
    if (existing)
      throw new BadRequestException('Already a member of this team');

    return this.prisma.teamMember.create({
      data: { teamId, userId: dto.userId },
      include: { user: { select: { id: true, fullName: true } } },
    });
  }

  async removeMember(teamId: string, userId: string) {
    const member = await this.prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
    });
    if (!member) throw new NotFoundException('Not a member of this team');
    await this.prisma.teamMember.delete({ where: { id: member.id } });
    return { success: true };
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SUPERVISOR,
];
const WRITE = [RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER];

@ApiTags('teams')
@ApiBearerAuth()
@Controller('teams')
export class TeamsController {
  constructor(private readonly service: TeamsService) {}

  @Roles(...READ)
  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  create(@Body() dto: CreateTeamDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTeamDto) {
    return this.service.update(id, dto);
  }

  @Roles(...WRITE)
  @Post(':id/members')
  @ApiOperation({ summary: 'Adds a field-role user to the team' })
  addMember(@Param('id') id: string, @Body() dto: AddMemberDto) {
    return this.service.addMember(id, dto);
  }

  @Roles(...WRITE)
  @Delete(':id/members/:userId')
  removeMember(@Param('id') id: string, @Param('userId') userId: string) {
    return this.service.removeMember(id, userId);
  }
}

@Module({
  controllers: [TeamsController],
  providers: [TeamsService],
})
export class TeamsModule {}
