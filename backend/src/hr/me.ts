import {
  Body,
  Controller,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/jwt-payload.interface';
import { AnyAuthenticated } from '../permissions/require-permission.decorator';
import { LeaveService, RequestLeaveDto } from './leave';
import { PayrollService } from './payroll';
import { sendPdf } from './payslip-pdf';

/** "••••1234": enough for someone to recognise their own account. */
export function maskAccount(value: string | null) {
  if (!value) return null;
  const tail = value.replace(/\s+/g, '').slice(-4);
  return `••••${tail}`;
}

/**
 * Self-service (خدمة ذاتية): anyone signed in sees their own file, balances,
 * requests and released payslips. The person is always the token's, never a
 * parameter, so there is nothing to tamper with.
 */
@Injectable()
export class MyHrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leave: LeaveService,
  ) {}

  async overview(actor: JwtPayload) {
    const profile = await this.prisma.employeeProfile.findUnique({
      where: { userId: actor.sub },
      include: {
        department: {
          select: { id: true, code: true, nameAr: true, nameEn: true },
        },
        manager: { select: { id: true, fullName: true } },
      },
    });
    if (!profile) return { profile: null, balances: [], requests: [] };
    const [balances, requests] = await Promise.all([
      this.leave.balancesFor(actor.sub, new Date().getUTCFullYear()),
      this.prisma.leaveRequest.findMany({
        where: { userId: actor.sub },
        orderBy: { startDate: 'desc' },
        take: 20,
        include: {
          leaveType: {
            select: { id: true, code: true, nameAr: true, nameEn: true },
          },
          decidedBy: { select: { id: true, fullName: true } },
        },
      }),
    ]);
    return {
      profile: {
        ...profile,
        nationalId: maskAccount(profile.nationalId),
        bankAccount: maskAccount(profile.bankAccount),
      },
      balances,
      requests,
    };
  }
}

@ApiTags('hr')
@ApiBearerAuth()
@Controller('hr/me')
export class MyHrController {
  constructor(
    private readonly service: MyHrService,
    private readonly leave: LeaveService,
    private readonly payroll: PayrollService,
  ) {}

  @AnyAuthenticated()
  @Get()
  @ApiOperation({ summary: 'My employee file, leave balances and requests' })
  overview(@CurrentUser() user: JwtPayload) {
    return this.service.overview(user);
  }

  @AnyAuthenticated()
  @Post('leave-requests')
  request(@Body() dto: RequestLeaveDto, @CurrentUser() user: JwtPayload) {
    return this.leave.create(user.sub, dto, user);
  }

  @AnyAuthenticated()
  @Post('leave-requests/:id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.leave.cancelOwn(id, user);
  }

  @AnyAuthenticated()
  @Get('payslips')
  payslips(@CurrentUser() user: JwtPayload) {
    return this.payroll.myPayslips(user.sub);
  }

  @AnyAuthenticated()
  @Get('payslips/:id/pdf')
  async payslipPdf(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) response: Response,
    @Query('locale') locale?: string,
  ) {
    const { buffer, filename } = await this.payroll.payslipPdf(
      id,
      locale === 'en' ? 'en' : 'ar',
      user.sub,
    );
    return sendPdf(response, buffer, filename);
  }
}
