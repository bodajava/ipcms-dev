import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { join } from 'path';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { RateLimitGuard } from './rate-limit/rate-limit.guard';
import { HealthModule } from './health/health.module';
import { RealtimeModule } from './realtime/realtime.module';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { AuditInterceptor } from './audit/audit.interceptor';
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
import { QualityModule } from './quality/quality.module';
import { ReportsModule } from './reports/reports.module';
import { SearchModule } from './search/search.module';
import { TeamsModule } from './teams/teams.module';
import { SitesModule } from './sites/sites.module';
import { InspectionsModule } from './inspections/inspections.module';
import { QuotesModule } from './quotes/quotes.module';
import { ContractsModule } from './contracts/contracts.module';
import { VisitsModule } from './visits/visits.module';
import { WorkOrdersModule } from './work-orders/work-orders.module';
import { InventoryModule } from './inventory/inventory.module';
import { ComplaintsModule } from './complaints/complaints.module';
import { InvoicesModule } from './invoices/invoices.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { BranchesModule } from './branches/branches.module';
import { ProcurementModule } from './procurement/procurement.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
      sortSchema: true,
    }),
    PrismaModule,
    RedisModule,
    RateLimitModule,
    CommonModule,
    StorageModule,
    MailModule,
    HealthModule,
    RealtimeModule,
    AuthModule,
    AuditModule,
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
    StaffModule,
    PlanningModule,
    ExpensesModule,
    SitesModule,
    InspectionsModule,
    QuotesModule,
    ContractsModule,
    VisitsModule,
    WorkOrdersModule,
    InventoryModule,
    ProcurementModule,
    ComplaintsModule,
    InvoicesModule,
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
