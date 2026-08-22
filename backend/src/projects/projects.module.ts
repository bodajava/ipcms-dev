import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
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
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import { ProjectStatus, RoleName } from '../../generated/prisma/enums';

export class CreateProjectDto {
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty() @IsUUID() customerId: string;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() managerId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  budget?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() description?: string;
}

export class UpdateProjectDto {
  @ApiPropertyOptional() @IsString() @MinLength(2) @IsOptional() name?: string;
  @ApiPropertyOptional({ enum: ProjectStatus })
  @IsEnum(ProjectStatus)
  @IsOptional()
  status?: ProjectStatus;
  @ApiPropertyOptional() @IsUUID() @IsOptional() managerId?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() startDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string;
  @ApiPropertyOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @IsOptional()
  budget?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() description?: string;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(dto: PaginationDto, status?: ProjectStatus) {
    const where = {
      ...(status ? { status } : {}),
      ...(dto.q
        ? { name: { contains: dto.q, mode: 'insensitive' as const } }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.project.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, name: true } },
          site: { select: { id: true, name: true } },
          manager: { select: { id: true, fullName: true } },
          _count: { select: { contracts: true, visits: true } },
        },
      }),
      this.prisma.project.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: {
        customer: true,
        site: true,
        manager: { select: { id: true, fullName: true } },
        contracts: true,
        visits: { orderBy: { scheduledAt: 'desc' }, take: 20 },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async create(dto: CreateProjectDto) {
    const { startDate, endDate, budget, ...rest } = dto;
    return this.reference.withReference('project', (reference) =>
      this.prisma.project.create({
        data: {
          ...rest,
          reference,
          startDate: new Date(startDate),
          endDate: endDate ? new Date(endDate) : null,
          budget: budget ?? null,
        },
        include: { customer: true, site: true },
      }),
    );
  }

  async update(id: string, dto: UpdateProjectDto) {
    await this.findOne(id);
    const { startDate, endDate, ...rest } = dto;
    return this.prisma.project.update({
      where: { id },
      data: {
        ...rest,
        ...(startDate ? { startDate: new Date(startDate) } : {}),
        ...(endDate ? { endDate: new Date(endDate) } : {}),
      },
    });
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SUPERVISOR,
  RoleName.SALES,
];
const WRITE = [RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER];

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  @Roles(...READ)
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: ProjectStatus,
  ) {
    return this.service.findAll(dto, status);
  }

  @Roles(...READ)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE)
  @Post()
  @ApiOperation({ summary: 'Creates an operational project (manual §2)' })
  create(@Body() dto: CreateProjectDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateProjectDto) {
    return this.service.update(id, dto);
  }
}

@Module({
  controllers: [ProjectsController],
  providers: [ProjectsService],
})
export class ProjectsModule {}
