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
import { CustomersService } from './customers.service';
import {
  CreateCustomerDto,
  CustomerContactDto,
  UpdateCustomerContactDto,
  UpdateCustomerDto,
} from './customers.dto';
import { PaginationDto } from '../common/dto/pagination.dto';
import { RequirePermission } from '../permissions/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { CustomerOverviewService } from './customer-overview.service';

@ApiTags('customers')
@ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly service: CustomersService,
    private readonly overviews: CustomerOverviewService,
  ) {}

  @RequirePermission('customers.read')
  @Get()
  @ApiOperation({ summary: 'List customers' })
  findAll(@Query() dto: PaginationDto) {
    return this.service.findAll(dto);
  }

  // The account section is included only for readers holding invoices.read.
  @RequirePermission('customers.read')
  @Get(':id/overview')
  @ApiOperation({ summary: 'Customer 360: KPIs, trends, timeline (§14, §18)' })
  overview(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.overviews.overview(id, user);
  }

  @RequirePermission('customers.read')
  @Get(':id')
  @ApiOperation({ summary: 'Customer file with sites, contracts and history' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @RequirePermission('customers.write')
  @Post()
  @ApiOperation({ summary: 'Create a customer' })
  create(@Body() dto: CreateCustomerDto) {
    return this.service.create(dto);
  }

  @RequirePermission('customers.write')
  @Patch(':id')
  @ApiOperation({ summary: 'Update a customer' })
  update(@Param('id') id: string, @Body() dto: UpdateCustomerDto) {
    return this.service.update(id, dto);
  }

  @RequirePermission('customers.delete')
  @Delete(':id')
  @ApiOperation({ summary: 'Deactivate a customer (history is preserved)' })
  deactivate(@Param('id') id: string) {
    return this.service.deactivate(id);
  }

  @RequirePermission('customers.write')
  @Post(':customerId/contacts')
  addContact(
    @Param('customerId') customerId: string,
    @Body() dto: CustomerContactDto,
  ) {
    return this.service.addContact(customerId, dto);
  }

  @RequirePermission('customers.write')
  @Patch(':customerId/contacts/:contactId')
  updateContact(
    @Param('customerId') customerId: string,
    @Param('contactId') contactId: string,
    @Body() dto: UpdateCustomerContactDto,
  ) {
    return this.service.updateContact(customerId, contactId, dto);
  }

  @RequirePermission('customers.write')
  @Delete(':customerId/contacts/:contactId')
  removeContact(
    @Param('customerId') customerId: string,
    @Param('contactId') contactId: string,
  ) {
    return this.service.removeContact(customerId, contactId);
  }
}
