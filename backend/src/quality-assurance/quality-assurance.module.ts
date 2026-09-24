import { Module } from '@nestjs/common';
import { AuditsService } from './audits.service';
import { NcrService } from './ncr.service';
import { QualityKpisService } from './quality-kpis.service';
import { QualityAssuranceController } from './quality-assurance.controller';

/**
 * The Inspection & QA department (قسم التفتيش وضمان الجودة): independent
 * audits of completed work scored on weighted checklists, the
 * non-conformance register, corrective and preventive actions with owners,
 * due dates and verification, and the department's KPIs.
 */
@Module({
  controllers: [QualityAssuranceController],
  providers: [AuditsService, NcrService, QualityKpisService],
})
export class QualityAssuranceModule {}
