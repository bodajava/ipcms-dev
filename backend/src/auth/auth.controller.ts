import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService, REFRESH_TOKEN_COOKIE } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';
import { ConfirmPasswordResetDto } from './dto/confirm-password-reset.dto';
import {
  ChangePasswordDto,
  CreateUserDto,
  UpdateUserDto,
} from './dto/manage-users.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import type { JwtPayload } from './jwt-payload.interface';
import { readCookie } from './authenticated-request';
import { PrismaService } from '../prisma/prisma.service';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { OtpService } from './otp/otp.service';
import {
  AnyAuthenticated,
  CustomerAccessible,
  RequirePermission,
} from '../permissions/require-permission.decorator';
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
    // The attributes have to match the ones the cookie was set with, or the
    // browser treats it as a different cookie and leaves the original in
    // place — a logout that reports success and does not log anyone out.
    const crossSite = process.env.NODE_ENV === 'production';
    res.clearCookie(REFRESH_TOKEN_COOKIE, {
      path: '/',
      sameSite: crossSite ? 'none' : 'lax',
      secure: crossSite,
      httpOnly: true,
    });
    return { success: true };
  }

  @Public()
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

  @AnyAuthenticated()
  @CustomerAccessible()
  @Get('me')
  @ApiOperation({
    summary: 'Current authenticated user, resolved fresh from the database',
  })
  async me(@CurrentUser() user: JwtPayload) {
    const record = await this.prisma.user.findUnique({
      where: { id: user.sub },
      include: {
        role: true,
        branch: true,
        customer: { select: { id: true, name: true } },
      },
    });
    if (!record) return null;
    return {
      id: record.id,
      email: record.email,
      fullName: record.fullName,
      role: record.role.name,
      branch: record.branch,
      customer: record.customer,
      permissions: await this.authService.permissionsFor(record),
    };
  }

  @RequirePermission('users.read')
  @Get('users')
  @ApiOperation({
    summary: 'Lists user accounts (users.read)',
  })
  async listUsers() {
    // Staff accounts only: portal logins are managed from the customer file.
    const users = await this.prisma.user.findMany({
      where: { role: { name: { not: RoleName.CUSTOMER } } },
      include: { role: true, branch: true },
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role.name,
      isActive: u.isActive,
      branch: u.branch,
    }));
  }

  @RequirePermission('users.manage')
  @Post('users')
  @ApiOperation({
    summary: 'Creates a user account (users.manage)',
  })
  createUser(@Body() dto: CreateUserDto, @CurrentUser() user: JwtPayload) {
    return this.authService.createUser(dto, user.role);
  }

  @RequirePermission('users.manage')
  @Patch('users/:id')
  @ApiOperation({ summary: 'Changes a role, name, or active state' })
  updateUser(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.authService.updateUser(user.sub, id, dto, user.role);
  }

  // Any signed-in user, for their own account only — the id comes from the
  // token, never from the body, so this cannot be aimed at someone else.
  @AnyAuthenticated()
  @CustomerAccessible()
  @Post('change-password')
  @ApiOperation({ summary: 'Changes your own password' })
  changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.authService.changeOwnPassword(
      user.sub,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  private setRefreshCookie(res: Response, token: string, maxAgeMs: number) {
    // In development the API and the app share localhost, so 'lax' holds and
    // is the stricter choice.
    //
    // Deployed, they are on different hosts — and on a platform like Vercel
    // different *sites*, because vercel.app is a public suffix, so
    // api.vercel.app and app.vercel.app are no more same-site than two
    // unrelated domains. A 'lax' cookie is then silently dropped by the
    // browser on the sign-in response: the request succeeds, a token comes
    // back, and the session still never starts. Safari discards it hardest.
    // 'none' is what makes a cross-site cookie legal, and it requires Secure.
    const crossSite = process.env.NODE_ENV === 'production';

    res.cookie(REFRESH_TOKEN_COOKIE, token, {
      httpOnly: true,
      sameSite: crossSite ? 'none' : 'lax',
      secure: crossSite,
      // '/' rather than '/auth', because the app reaches this API through a
      // same-origin proxy: the browser stores the cookie against the app's
      // origin, and the refresh call arrives at the proxy's path, not this
      // one. Scoped to '/auth' the cookie would simply never be sent, and the
      // session would end on the next reload. Still httpOnly, so no script
      // can read it wherever it is sent.
      path: '/',
      maxAge: maxAgeMs,
    });
  }
}
