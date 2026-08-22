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
} from '@nestjs/common';
import { PartialType } from '@nestjs/swagger';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';

export class CreateBranchDto {
  @ApiProperty() @IsString() @MinLength(2) code: string;
  @ApiProperty() @IsString() @MinLength(2) nameAr: string;
  @ApiProperty() @IsString() @MinLength(2) nameEn: string;
  @ApiPropertyOptional() @IsString() @IsOptional() city?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() address?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() phone?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() email?: string;
}

export class UpdateBranchDto extends PartialType(CreateBranchDto) {
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.branch.findMany({
      orderBy: [{ isActive: 'desc' }, { code: 'asc' }],
      include: {
        _count: {
          select: {
            users: true,
            teams: true,
            warehouses: true,
            assets: true,
            sites: true,
            purchaseOrders: true,
          },
        },
      },
    });
  }

  async findOne(id: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      include: {
        users: {
          where: { isActive: true },
          select: { id: true, fullName: true, email: true },
          orderBy: { fullName: 'asc' },
        },
        teams: { select: { id: true, name: true, isActive: true } },
        warehouses: {
          select: { id: true, code: true, name: true, isActive: true },
        },
        assets: { select: { id: true, code: true, name: true, status: true } },
        sites: { select: { id: true, name: true, city: true, isActive: true } },
      },
    });
    if (!branch) throw new NotFoundException('Branch not found');
    return branch;
  }

  create(dto: CreateBranchDto) {
    return this.prisma.branch.create({
      data: { ...dto, code: dto.code.trim().toUpperCase() },
    });
  }

  async update(id: string, dto: UpdateBranchDto) {
    await this.findOne(id);
    return this.prisma.branch.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.code ? { code: dto.code.trim().toUpperCase() } : {}),
      },
    });
  }
}

const READ = Object.values(RoleName);
const WRITE = [RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER];

@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchesController {
  constructor(private readonly service: BranchesService) {}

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
  create(@Body() dto: CreateBranchDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE)
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateBranchDto) {
    return this.service.update(id, dto);
  }
}

@Module({
  controllers: [BranchesController],
  providers: [BranchesService],
})
export class BranchesModule {}
