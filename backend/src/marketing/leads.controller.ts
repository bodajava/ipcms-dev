import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../permissions/require-permission.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { LeadsService } from './leads.service';
import {
  AssignLeadDto,
  ChangeLeadStatusDto,
  ConvertLeadDto,
  CreateLeadDto,
  DuplicateQueryDto,
  LeadQueryDto,
  LogActivityDto,
  UpdateLeadDto,
} from './marketing.dto';

@ApiTags('leads')
@ApiBearerAuth()
@Controller('leads')
export class LeadsController {
  constructor(private readonly service: LeadsService) {}

  @RequirePermission('leads.read')
  @Get()
  @ApiOperation({ summary: 'The lead pipeline, filterable and searchable' })
  list(@Query() dto: LeadQueryDto, @CurrentUser() user: JwtPayload) {
    return this.service.list(dto, user);
  }

  @RequirePermission('leads.read')
  @Get('pipeline')
  pipeline(
    @CurrentUser() user: JwtPayload,
    @Query('mine') mine?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    return this.service.pipeline(user, mine, campaignId);
  }

  @RequirePermission('leads.read')
  @Get('duplicates')
  @ApiOperation({ summary: 'Leads and customers sharing a phone number' })
  duplicates(@Query() dto: DuplicateQueryDto) {
    return this.service.duplicates(dto.phone, dto.excludeId);
  }

  @RequirePermission('leads.read')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('leads.write')
  @Post()
  create(@Body() dto: CreateLeadDto, @CurrentUser() user: JwtPayload) {
    return this.service.create(dto, user);
  }

  @RequirePermission('leads.write')
  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateLeadDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.update(id, dto, user);
  }

  @RequirePermission('leads.write')
  @Patch(':id/status')
  @ApiOperation({ summary: 'Move a lead through the pipeline' })
  changeStatus(
    @Param('id') id: string,
    @Body() dto: ChangeLeadStatusDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.changeStatus(id, dto, user);
  }

  @RequirePermission('leads.write')
  @Patch(':id/assign')
  @ApiOperation({ summary: 'Assign a lead (or claim an unassigned one)' })
  assign(
    @Param('id') id: string,
    @Body() dto: AssignLeadDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.assign(id, dto, user);
  }

  @RequirePermission('leads.write')
  @Post(':id/activities')
  logActivity(
    @Param('id') id: string,
    @Body() dto: LogActivityDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.logActivity(id, dto, user);
  }

  @RequirePermission('leads.write')
  @Post(':id/convert')
  @ApiOperation({ summary: 'Turn a lead into a customer (new or existing)' })
  convert(
    @Param('id') id: string,
    @Body() dto: ConvertLeadDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.service.convert(id, dto, user);
  }

  @RequirePermission('leads.delete')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
