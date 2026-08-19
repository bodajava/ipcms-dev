import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService, REFRESH_TOKEN_COOKIE } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { ConfirmPasswordResetDto } from './dto/confirm-password-reset.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import type { JwtPayload } from './jwt-payload.interface';
import { readCookie } from './authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { RateLimitGuard } from '../rate-limit/rate-limit.guard';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { OtpService } from './otp/otp.service';
import { Roles } from './decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
    private readonly otpService: OtpService,
  ) {}

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit(10, 60)
  @Post('login')
  @ApiOperation({
    summary:
      'Email + password login, issues an access token and a refresh cookie',
  })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.login(dto.email, dto.password);
    this.setRefreshCookie(
      res,
      session.refreshToken,
      session.refreshTokenMaxAgeMs,
    );
    return { accessToken: session.accessToken, user: session.user };
  }

  @Public()
  @Post('refresh')
  @ApiOperation({
    summary:
      'Rotates the refresh token (from cookie) and issues a new access token',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const raw = readCookie(req, REFRESH_TOKEN_COOKIE);
    const session = await this.authService.refresh(raw);
    this.setRefreshCookie(
      res,
      session.refreshToken,
      session.refreshTokenMaxAgeMs,
    );
    return { accessToken: session.accessToken, user: session.user };
  }

  @Public()
  @Post('logout')
  @ApiOperation({
    summary: 'Revokes the current refresh token and clears the cookie',
  })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const raw = readCookie(req, REFRESH_TOKEN_COOKIE);
    await this.authService.logout(raw);
    res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/auth' });
    return { success: true };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit(3, 15 * 60)
  @Post('password-reset/request')
  @ApiOperation({
    summary:
      'Requests a password-reset OTP. Always returns success to avoid leaking which emails exist.',
  })
  async requestPasswordReset(
    @Body() dto: RequestPasswordResetDto,
    @Req() req: Request,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (user?.isActive) {
      // Locale comes from the caller so the code arrives in the language the
      // user is actually reading the app in.
      const locale = req.headers['accept-language']?.startsWith('ar')
        ? 'ar'
        : 'en';
      await this.otpService.generate('password-reset', dto.email, locale);
    }
    return { success: true };
  }

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit(10, 15 * 60)
  @Post('password-reset/confirm')
  @ApiOperation({
    summary:
      'Verifies the OTP and sets a new password, revoking all existing sessions',
  })
  async confirmPasswordReset(@Body() dto: ConfirmPasswordResetDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) throw new UnauthorizedException('Invalid code');

    const valid = await this.otpService.verify(
      'password-reset',
      dto.email,
      dto.code,
    );
    if (!valid) throw new UnauthorizedException('Invalid or expired code');

    await this.authService.setPassword(user.id, dto.newPassword);
    return { success: true };
  }

  @Get('me')
  @ApiOperation({
    summary: 'Current authenticated user, resolved fresh from the database',
  })
  async me(@CurrentUser() user: JwtPayload) {
    const record = await this.prisma.user.findUnique({
      where: { id: user.sub },
      include: { role: true },
    });
    if (!record) return null;
    return {
      id: record.id,
      email: record.email,
      fullName: record.fullName,
      role: record.role.name,
    };
  }

  @Roles(RoleName.SENIOR_MANAGEMENT, RoleName.OPERATIONS_MANAGER)
  @Get('users')
  @ApiOperation({
    summary:
      'Lists user accounts — senior management / operations manager only',
  })
  async listUsers() {
    const users = await this.prisma.user.findMany({
      include: { role: true },
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role.name,
      isActive: u.isActive,
    }));
  }

  private setRefreshCookie(res: Response, token: string, maxAgeMs: number) {
    res.cookie(REFRESH_TOKEN_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/auth',
      maxAge: maxAgeMs,
    });
  }
}
