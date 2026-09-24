import {
  Body,
  Controller,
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
import { AuditsService } from './audits.service';
import { NcrService } from './ncr.service';
import { QualityKpisService } from './quality-kpis.service';
import {
  ActionQueryDto,
  AuditQueryDto,
  CandidatesQueryDto,
  CloseNcrDto,
  CompleteActionDto,
  CreateActionDto,
  CreateAuditDto,
  CreateNcrDto,
  KpiQueryDto,
  NcrQueryDto,
  ReasonDto,
  SubmitAuditDto,
  UpdateActionDto,
  UpdateNcrDto,
  VerifyActionDto,
} from './quality-assurance.dto';

// Same /quality prefix as the incidents and checklists controller, so the
// audit log files every QA write under one entity.
@ApiTags('quality')
@ApiBearerAuth()
@Controller('quality')
export class QualityAssuranceController {
  constructor(
    private readonly audits: AuditsService,
    private readonly ncrs: NcrService,
    private readonly kpi: QualityKpisService,
  ) {}

  // --- audits ----------------------------------------------------------------

  @RequirePermission('quality.audit')
  @Get('audits')
  @ApiOperation({ summary: 'QA audits of completed work' })
  listAudits(@Query() dto: AuditQueryDto, @CurrentUser() user: JwtPayload) {
    return this.audits.list(dto, user);
  }

  @RequirePermission('quality.manageAudits')
  @Get('audit-candidates')
  @ApiOperation({ summary: 'Unaudited completed jobs, riskiest first' })
  candidates(@Query() dto: CandidatesQueryDto) {
    return this.audits.candidates(dto);
  }

  @RequirePermission('quality.audit')
  @Get('audits/:id')
  audit(@Param('id') id: string) {
    return this.audits.findOne(id);
  }

  @RequirePermission('quality.audit')
  @Post('audits')
  @ApiOperation({ summary: 'Plan an audit (of a job, a site or a process)' })
  planAudit(@Body() dto: CreateAuditDto, @CurrentUser() user: JwtPayload) {
    return this.audits.create(dto, user);
  }

  @RequirePermission('quality.audit')
  @Post('audits/:id/start')
  startAudit(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.audits.start(id, user);
  }

  @RequirePermission('quality.audit')
  @Post('audits/:id/submit')
  @ApiOperation({
    summary: 'Record the answers; scores, grades and raises NCRs',
  })
  submitAudit(
    @Param('id') id: string,
    @Body() dto: SubmitAuditDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.audits.submit(id, dto, user);
  }

  @RequirePermission('quality.manageAudits')
  @Post('audits/:id/cancel')
  cancelAudit(@Param('id') id: string, @Body() dto: ReasonDto) {
    return this.audits.cancel(id, dto);
  }

  // --- non-conformances --------------------------------------------------------

  @RequirePermission('quality.raiseNcr')
  @Get('non-conformances')
  @ApiOperation({ summary: 'The non-conformance register' })
  listNcrs(@Query() dto: NcrQueryDto) {
    return this.ncrs.list(dto);
  }

  // Open to action owners too: an owner in any role needs the NCR's context.
  @RequirePermission('quality.ownActions')
  @Get('non-conformances/:id')
  ncr(@Param('id') id: string) {
    return this.ncrs.findOne(id);
  }

  @RequirePermission('quality.raiseNcr')
  @Post('non-conformances')
  raiseNcr(@Body() dto: CreateNcrDto, @CurrentUser() user: JwtPayload) {
    return this.ncrs.create(dto, user);
  }

  // QA, or the NCR's owner for the root cause (checked in the service).
  @RequirePermission('quality.ownActions')
  @Patch('non-conformances/:id')
  updateNcr(
    @Param('id') id: string,
    @Body() dto: UpdateNcrDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.update(id, dto, user);
  }

  // QA, or the NCR's owner (checked in the service).
  @RequirePermission('quality.ownActions')
  @Post('non-conformances/:id/actions')
  @ApiOperation({
    summary: 'Plan a correction, corrective or preventive action',
  })
  addAction(
    @Param('id') id: string,
    @Body() dto: CreateActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.addAction(id, dto, user);
  }

  @RequirePermission('quality.manageNcr')
  @Post('non-conformances/:id/close')
  @ApiOperation({ summary: 'Close with a verified cause and action' })
  closeNcr(
    @Param('id') id: string,
    @Body() dto: CloseNcrDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.close(id, dto, user);
  }

  @RequirePermission('quality.manageNcr')
  @Post('non-conformances/:id/cancel')
  cancelNcr(
    @Param('id') id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.cancel(id, dto, user);
  }

  // --- corrective actions ----------------------------------------------------

  @RequirePermission('quality.ownActions')
  @Get('actions')
  @ApiOperation({ summary: 'Corrective actions; only one’s own outside QA' })
  listActions(@Query() dto: ActionQueryDto, @CurrentUser() user: JwtPayload) {
    return this.ncrs.listActions(dto, user);
  }

  @RequirePermission('quality.manageNcr')
  @Patch('actions/:id')
  updateAction(@Param('id') id: string, @Body() dto: UpdateActionDto) {
    return this.ncrs.updateAction(id, dto);
  }

  @RequirePermission('quality.ownActions')
  @Post('actions/:id/start')
  startAction(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.ncrs.start(id, user);
  }

  @RequirePermission('quality.ownActions')
  @Post('actions/:id/complete')
  completeAction(
    @Param('id') id: string,
    @Body() dto: CompleteActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.complete(id, dto, user);
  }

  @RequirePermission('quality.manageNcr')
  @Post('actions/:id/verify')
  @ApiOperation({ summary: 'Verify an action effective, or send it back' })
  verifyAction(
    @Param('id') id: string,
    @Body() dto: VerifyActionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.ncrs.verify(id, dto, user);
  }

  @RequirePermission('quality.manageNcr')
  @Post('actions/:id/cancel')
  cancelAction(@Param('id') id: string, @Body() dto: ReasonDto) {
    return this.ncrs.cancelAction(id, dto);
  }

  // --- KPIs ------------------------------------------------------------------

  @RequirePermission('quality.kpis')
  @Get('kpis')
  @ApiOperation({ summary: 'Audit, NCR, CAPA and service-quality KPIs' })
  kpis(@Query() dto: KpiQueryDto) {
    return this.kpi.kpis(dto);
  }
}
