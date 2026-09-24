import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { CustomerOverviewService } from './customer-overview.service';

@Module({
  controllers: [CustomersController],
  providers: [CustomersService, CustomerOverviewService],
})
export class CustomersModule {}
