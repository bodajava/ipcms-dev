import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ReportPdfService } from '../reports/report-pdf.service';
import { EmployeesController, EmployeesService } from './employees';
import { LeaveController, LeaveService } from './leave';
import { PayrollController, PayrollService } from './payroll';
import { MyHrController, MyHrService } from './me';

/**
 * HR (نظام الموارد البشرية): employee files and departments, leave, and
 * monthly payroll, plus everyone's own self-service view. It builds on the
 * staff module's attendance register and credentials rather than replacing
 * them. ReportPdfService is stateless, so it is provided here directly
 * instead of widening the reports module's exports.
 */
@Module({
  imports: [AuthModule],
  // MyHrController is registered first: its static `hr/me` routes must not
  // be shadowed by any `hr/:param` route.
  controllers: [
    MyHrController,
    EmployeesController,
    LeaveController,
    PayrollController,
  ],
  providers: [
    EmployeesService,
    LeaveService,
    PayrollService,
    MyHrService,
    ReportPdfService,
  ],
})
export class HrModule {}
