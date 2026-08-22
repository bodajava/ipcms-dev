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
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';

// Role matrix from the manual §19: sales owns the customer relationship;
// management and operations can see everything.
const READ_ROLES = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
  RoleName.SUPERVISOR,
  RoleName.FINANCE,
  RoleName.QUALITY_OFFICER,
];
const WRITE_ROLES = [
  RoleName.SENIOR_MANAGEMENT,
  RoleName.OPERATIONS_MANAGER,
  RoleName.SALES,
];

@ApiTags('customers')
@ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(private readonly service: CustomersService) {}

  @Roles(...READ_ROLES)
  @Get()
  @ApiOperation({ summary: 'List customers' })
  findAll(@Query() dto: PaginationDto) {
    return this.service.findAll(dto);
  }

  @Roles(...READ_ROLES)
  @Get(':id')
  @ApiOperation({ summary: 'Customer file with sites, contracts and history' })
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Roles(...WRITE_ROLES)
  @Post()
  @ApiOperation({ summary: 'Create a customer' })
  create(@Body() dto: CreateCustomerDto) {
    return this.service.create(dto);
  }

  @Roles(...WRITE_ROLES)
  @Patch(':id')
  @ApiOperation({ summary: 'Update a customer' })
  update(@Param('id') id: string, @Body() dto: UpdateCustomerDto) {
    return this.service.update(id, dto);
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER)
  @Delete(':id')
  @ApiOperation({ summary: 'Deactivate a customer (history is preserved)' })
  deactivate(@Param('id') id: string) {
    return this.service.deactivate(id);
  }

  @Roles(...WRITE_ROLES)
  @Post(':customerId/contacts')
  addContact(
    @Param('customerId') customerId: string,
    @Body() dto: CustomerContactDto,
  ) {
    return this.service.addContact(customerId, dto);
  }

  @Roles(...WRITE_ROLES)
  @Patch(':customerId/contacts/:contactId')
  updateContact(
    @Param('customerId') customerId: string,
    @Param('contactId') contactId: string,
    @Body() dto: UpdateCustomerContactDto,
  ) {
    return this.service.updateContact(customerId, contactId, dto);
  }

  @Roles(...WRITE_ROLES)
  @Delete(':customerId/contacts/:contactId')
  removeContact(
    @Param('customerId') customerId: string,
    @Param('contactId') contactId: string,
  ) {
    return this.service.removeContact(customerId, contactId);
  }
}
