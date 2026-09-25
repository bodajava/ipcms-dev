import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { join } from 'path';
import { PrismaModule } from './prisma/prisma.module';
import { KvModule } from './kv/kv.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { RateLimitGuard } from './rate-limit/rate-limit.guard';
import { HealthModule } from './health/health.module';
import { SetupModule } from './setup/setup.module';
import { RealtimeModule } from './realtime/realtime.module';
import { NotificationsModule } from './notifications/notifications.module';
import { StockAlertsModule } from './stock-alerts/stock-alerts.module';
import { PermissionsModule } from './permissions/permissions.module';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { AuditInterceptor } from './audit/audit.interceptor';
import { SignaturesModule } from './signatures/signatures.module';
import { CommonModule } from './common/common.module';
import { StorageModule } from './storage/storage.module';
import { MailModule } from './mail/mail.module';
import { ReferenceDataModule } from './common/reference-data.module';
import { CustomersModule } from './customers/customers.module';
import { ProjectsModule } from './projects/projects.module';
import { AssetsModule } from './assets/assets.module';
import { ExpensesModule } from './expenses/expenses.module';
import { PlanningModule } from './planning/planning.module';
import { StaffModule } from './staff/staff.module';
import { HrModule } from './hr/hr.module';
import { QualityModule } from './quality/quality.module';
import { QualityAssuranceModule } from './quality-assurance/quality-assurance.module';
import { ReportsModule } from './reports/reports.module';
import { SearchModule } from './search/search.module';
import { TeamsModule } from './teams/teams.module';
import { SitesModule } from './sites/sites.module';
import { MonitoringDevicesModule } from './monitoring-devices/monitoring-devices.module';
import { InspectionsModule } from './inspections/inspections.module';
import { QuotesModule } from './quotes/quotes.module';
import { MarketingModule } from './marketing/marketing.module';
import { ContractsModule } from './contracts/contracts.module';
import { VisitsModule } from './visits/visits.module';
import { CalendarModule } from './calendar/calendar.module';
import { WorkOrdersModule } from './work-orders/work-orders.module';
import { InventoryModule } from './inventory/inventory.module';
import { ComplaintsModule } from './complaints/complaints.module';
import { InvoicesModule } from './invoices/invoices.module';
import { PortalModule } from './portal/portal.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { BranchesModule } from './branches/branches.module';
import { ProcurementModule } from './procurement/procurement.module';
import { LedgerModule } from './finance/ledger.service';
import { FinanceModule } from './finance/finance.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      // In development the schema is written to src/schema.gql, which is
      // committed, so a change to a resolver shows up as a reviewable diff.
      //
      // In production it is built in memory instead. Writing it there is not
      // merely unnecessary, it is fatal: a serverless filesystem is read-only,
      // so the write fails with EROFS during module init and takes the whole
      // application down before it answers a single request. The error names
      // mkdir on a directory nobody would think to look at, which is a long
      // way from "GraphQL wanted to save a file".
      autoSchemaFile:
        process.env.NODE_ENV === 'production'
          ? true
          : join(process.cwd(), 'src/schema.gql'),
      sortSchema: true,
    }),
    PrismaModule,
    KvModule,
    RateLimitModule,
    CommonModule,
    StorageModule,
    MailModule,
    HealthModule,
    SetupModule,
    RealtimeModule,
    NotificationsModule,
    PermissionsModule,
    AuthModule,
    AuditModule,
    LedgerModule,
    // Business modules, in the order the manual's operating cycle runs.
    ReferenceDataModule,
    BranchesModule,
    CustomersModule,
    ProjectsModule,
    AssetsModule,
    TeamsModule,
    SearchModule,
    ReportsModule,
    QualityModule,
    QualityAssuranceModule,
    StaffModule,
    HrModule,
    PlanningModule,
    ExpensesModule,
    SitesModule,
    MonitoringDevicesModule,
    InspectionsModule,
    QuotesModule,
    MarketingModule,
    ContractsModule,
    VisitsModule,
    CalendarModule,
    WorkOrdersModule,
    SignaturesModule,
    InventoryModule,
    StockAlertsModule,
    ProcurementModule,
    ComplaintsModule,
    InvoicesModule,
    PortalModule,
    FinanceModule,
    DashboardModule,
  ],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    // Global, so undecorated endpoints get the default ceiling. Registered
    // here rather than per-controller: applied both globally and with
    // @UseGuards it would run twice on the same request and count each one
    // twice, quietly halving the tight limits on auth.
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
