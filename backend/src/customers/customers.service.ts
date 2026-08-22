import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ReferenceService } from '../common/reference.service';
import { PaginationDto, paginated } from '../common/dto/pagination.dto';
import {
  CreateCustomerDto,
  CustomerContactDto,
  UpdateCustomerContactDto,
  UpdateCustomerDto,
} from './customers.dto';

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reference: ReferenceService,
  ) {}

  async findAll(dto: PaginationDto) {
    const where = dto.q
      ? {
          OR: [
            { name: { contains: dto.q, mode: 'insensitive' as const } },
            { code: { contains: dto.q, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        skip: dto.skip,
        take: dto.pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          contacts: { where: { isPrimary: true }, take: 1 },
          _count: { select: { sites: true, contracts: true } },
        },
      }),
      this.prisma.customer.count({ where }),
    ]);

    return paginated(items, total, dto);
  }

  async findOne(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        contacts: true,
        sites: true,
        contracts: { orderBy: { createdAt: 'desc' }, take: 10 },
        inspections: { orderBy: { scheduledAt: 'desc' }, take: 10 },
        invoices: { orderBy: { issueDate: 'desc' }, take: 10 },
        complaints: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    return customer;
  }

  async create(dto: CreateCustomerDto) {
    const { contacts, ...data } = dto;
    return this.reference.withReference('customer', (code) =>
      this.prisma.customer.create({
        data: {
          ...data,
          code,
          contacts: contacts?.length ? { create: contacts } : undefined,
        },
        include: { contacts: true },
      }),
    );
  }

  async update(id: string, dto: UpdateCustomerDto) {
    await this.findOne(id);
    return this.prisma.customer.update({ where: { id }, data: dto });
  }

  // Customers are deactivated, never deleted — their service history is the
  // record the manual (§21) exists to preserve.
  async deactivate(id: string) {
    await this.findOne(id);
    return this.prisma.customer.update({
      where: { id },
      data: { isActive: false },
    });
  }

  async addContact(customerId: string, dto: CustomerContactDto) {
    await this.findOne(customerId);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.customerContact.updateMany({
          where: { customerId },
          data: { isPrimary: false },
        });
      }
      return tx.customerContact.create({ data: { ...dto, customerId } });
    });
  }

  async updateContact(
    customerId: string,
    contactId: string,
    dto: UpdateCustomerContactDto,
  ) {
    const contact = await this.prisma.customerContact.findUnique({
      where: { id: contactId },
    });
    if (!contact || contact.customerId !== customerId) {
      throw new NotFoundException('Customer contact not found');
    }
    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.customerContact.updateMany({
          where: { customerId, id: { not: contactId } },
          data: { isPrimary: false },
        });
      }
      return tx.customerContact.update({ where: { id: contactId }, data: dto });
    });
  }

  async removeContact(customerId: string, contactId: string) {
    const contact = await this.prisma.customerContact.findUnique({
      where: { id: contactId },
    });
    if (!contact || contact.customerId !== customerId) {
      throw new NotFoundException('Customer contact not found');
    }
    return this.prisma.customerContact.delete({ where: { id: contactId } });
  }
}
