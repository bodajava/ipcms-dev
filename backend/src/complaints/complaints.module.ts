import {
  BadRequestException,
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
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import { Roles } from '../auth/decorators/roles.decorator';
import {
  ComplaintStatus,
  RoleName,
  SeverityLevel,
} from '../../generated/prisma/enums';

export class CreateComplaintDto {
  @ApiProperty() @IsUUID() customerId: string;
  @ApiProperty() @IsString() @MinLength(3) subject: string;
  @ApiProperty() @IsString() @MinLength(3) description: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() siteId?: string;
  @ApiPropertyOptional({ enum: SeverityLevel })
  @IsEnum(SeverityLevel)
  @IsOptional()
  severity?: SeverityLevel;
  @ApiPropertyOptional() @IsUUID() @IsOptional() assignedToId?: string;
}

export class ResolveComplaintDto {
  @ApiProperty({
    description: 'Required — a complaint cannot close without one',
  })
  @IsString()
  @MinLength(3)
  rootCause: string;

  @ApiProperty({ description: 'Required — what was actually done about it' })
  @IsString()
  @MinLength(3)
  correctiveAction: string;
}

@Injectable()
export class ComplaintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(dto: PaginationDto, status?: ComplaintStatus) {
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.complaint.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          customer: { select: { id: true, name: true } },
          site: { select: { id: true, name: true } },
          assignedTo: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.complaint.count({ where }),
    ]);
    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const complaint = await this.prisma.complaint.findUnique({
      where: { id },
      include: {
        customer: true,
        site: true,
        assignedTo: { select: { id: true, fullName: true } },
      },
    });
    if (!complaint) throw new NotFoundException('Complaint not found');
    return complaint;
  }

  create(dto: CreateComplaintDto) {
    return this.reference.withReference('complaint', (reference) =>
      this.prisma.complaint.create({
        data: { ...dto, reference },
        include: { customer: true, site: true },
      }),
    );
  }

  async assign(id: string, assignedToId: string) {
    await this.findOne(id);
    return this.prisma.complaint.update({
      where: { id },
      data: { assignedToId, status: ComplaintStatus.INVESTIGATING },
    });
  }

  // §14 makes root cause and corrective action the price of closing a
  // complaint — enforced here rather than left to whoever fills the form.
  async resolve(id: string, dto: ResolveComplaintDto) {
    const complaint = await this.findOne(id);
    if (complaint.status === ComplaintStatus.CLOSED) {
      throw new BadRequestException('This complaint is already closed');
    }
    return this.prisma.complaint.update({
      where: { id },
      data: {
        rootCause: dto.rootCause,
        correctiveAction: dto.correctiveAction,
        status: ComplaintStatus.RESOLVED,
        resolvedAt: new Date(),
      },
    });
  }

  async close(id: string) {
    const complaint = await this.findOne(id);
    if (!complaint.rootCause || !complaint.correctiveAction) {
      throw new BadRequestException(
        'Record the root cause and corrective action before closing this complaint',
      );
    }
    return this.prisma.complaint.update({
      where: { id },
      data: { status: ComplaintStatus.CLOSED },
    });
  }
}

const READ = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.QUALITY_OFFICER,
  RoleName.SUPERVISOR,
  RoleName.SALES,
];
const WRITE = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.QUALITY_OFFICER,
  RoleName.SALES,
];

@ApiTags('complaints')
@ApiBearerAuth()
@Controller('complaints')
export class ComplaintsController {
  constructor(private readonly service: ComplaintsService) {}

  @Roles(...READ)
  @Get()
  findAll(
    @Query() dto: PaginationDto,
    @Query('status') status?: ComplaintStatus,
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
  create(@Body() dto: CreateComplaintDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id/assign/:userId')
  assign(@Param('id') id: string, @Param('userId') userId: string) {
    return this.service.assign(id, userId);
  }

  @Roles(
    RoleName.SENIOR_MANAGEMENT,
    RoleName.OPERATIONS_MANAGER,
    RoleName.QUALITY_OFFICER,
  )
  @Post(':id/resolve')
  @ApiOperation({ summary: 'Record root cause and corrective action' })
  resolve(@Param('id') id: string, @Body() dto: ResolveComplaintDto) {
    return this.service.resolve(id, dto);
  }

  @Roles(
    RoleName.SENIOR_MANAGEMENT,
    RoleName.OPERATIONS_MANAGER,
    RoleName.QUALITY_OFFICER,
  )
  @Patch(':id/close')
  close(@Param('id') id: string) {
    return this.service.close(id);
  }
}

@Module({
  controllers: [ComplaintsController],
  providers: [ComplaintsService],
})
export class ComplaintsModule {}
