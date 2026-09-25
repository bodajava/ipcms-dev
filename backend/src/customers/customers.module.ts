import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CustomerOverviewService } from './customer-overview.service';
import { PortalAccessService } from './portal-access.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [CustomersController],
  providers: [CustomersService, CustomerOverviewService, PortalAccessService],
})
export class CustomersModule {}
