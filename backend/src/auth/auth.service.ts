import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, createHash } from 'crypto';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from './jwt-payload.interface';
import { RoleName } from '../../generated/prisma/enums';
import { PermissionsService } from '../permissions/permissions.service';

export const REFRESH_TOKEN_COOKIE = 'refresh_token';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ACCESS_TOKEN_TTL = '15m';

type UserWithRole = {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  role: { name: string };
  branch?: { id: string; code: string; nameAr: string; nameEn: string } | null;
  customer?: { id: string; name: string; isActive: boolean } | null;
};

const SESSION_INCLUDE = {
  role: true,
  branch: true,
  customer: { select: { id: true, name: true, isActive: true } },
} as const;

/**
 * A portal login stands only while it is linked to an active customer; an
 * unlinked or deactivated customer's contacts are signed out at their next
 * refresh.
 */
function assertPortalLinkStands(user: UserWithRole) {
  if (
    user.role.name === RoleName.CUSTOMER &&
    (!user.customer || !user.customer.isActive)
  ) {
    throw new UnauthorizedException('Account is inactive');
  }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly permissions: PermissionsService,
  ) {}

  /**
   * The caller's effective permission keys, sent with the session so the app
   * can hide what the API would refuse. Presentation only: every request is
   * checked again by PermissionsGuard.
   */
  async permissionsFor(user: { id: string; role: { name: string } }) {
    const granted = await this.permissions.forUser({
      sub: user.id,
      role: user.role.name as RoleName,
    });
    return [...granted];
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: SESSION_INCLUDE,
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    assertPortalLinkStands(user);
    // Shown on the employee dashboard and the customer's portal-access list.
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    return this.issueSession(user);
  }

  async refresh(rawToken: string | undefined) {
    if (!rawToken) throw new UnauthorizedException('Missing refresh token');

    const tokenHash = this.hashToken(rawToken);
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { include: SESSION_INCLUDE } },
    });
    if (!record) throw new UnauthorizedException('Invalid refresh token');

    if (record.revokedAt) {
      // A revoked token being presented again means it was stolen and used
      // by someone else after the legitimate rotation — kill every session.
      await this.revokeAllForUser(record.userId);
      throw new UnauthorizedException(
        'Refresh token reuse detected — all sessions revoked',
      );
    }
    if (record.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }
    if (!record.user.isActive) {
      throw new UnauthorizedException('Account is inactive');
    }
    assertPortalLinkStands(record.user);

    const session = await this.issueSession(record.user);
    await this.prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date(), replacedBy: session.refreshTokenId },
    });
    return session;
  }

  async logout(rawToken: string | undefined) {
    if (!rawToken) return;
    const tokenHash = this.hashToken(rawToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async setPassword(userId: string, newPassword: string) {
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    await this.revokeAllForUser(userId);
  }

  /**
   * Changes the caller's own password.
   *
   * The current password is verified even though they are already signed in:
   * without it, a borrowed unlocked laptop becomes a permanent account
   * takeover. setPassword revokes every refresh token, so other devices are
   * signed out — which is what you want after changing a password.
   */
  async changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Account not found');

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) throw new UnauthorizedException('Current password is wrong');

    if (currentPassword === newPassword) {
      throw new BadRequestException(
        'The new password is the same as the current one',
      );
    }

    await this.setPassword(userId, newPassword);
    return { success: true };
  }

  async createUser(
    dto: {
      email: string;
      fullName: string;
      role: RoleName;
      password: string;
      branchId?: string;
    },
    actorRole: RoleName,
    // Internal only: set by the customer file when it issues a portal login.
    portal?: { customerId: string; customerContactId?: string },
  ) {
    assertMayAssignRole(actorRole, dto.role);
    if (dto.role === RoleName.CUSTOMER && !portal) {
      throw new BadRequestException(
        'Portal access is given from the customer file, not as a staff account',
      );
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new BadRequestException(
        'An account with that email already exists',
      );
    }

    const role = await this.prisma.role.findUnique({
      where: { name: dto.role },
    });
    if (!role) throw new BadRequestException('No such role');

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        fullName: dto.fullName,
        roleId: role.id,
        branchId: portal ? null : dto.branchId,
        customerId: portal?.customerId ?? null,
        customerContactId: portal?.customerContactId ?? null,
        passwordHash: await bcrypt.hash(dto.password, 12),
      },
      include: { role: true, branch: true },
    });
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role.name,
      isActive: user.isActive,
      branch: user.branch,
    };
  }

  /**
   * Changes someone else's role or active state.
   *
   * Two locks. Nobody can deactivate or demote themselves — the usual way an
   * administrator ends up locked out of their own system. And the last active
   * senior manager cannot be removed either way, because an installation with
   * nobody able to administer it cannot be recovered from inside the app.
   *
   * A third lock applies once `users.manage` is granted beyond senior
   * management: only a senior manager may make someone a senior manager or
   * change a senior manager's account. Otherwise holding `users.manage` would
   * be a way to promote yourself to superuser.
   */
  async updateUser(
    actorId: string,
    userId: string,
    dto: {
      role?: RoleName;
      isActive?: boolean;
      fullName?: string;
      branchId?: string;
    },
    actorRole: RoleName,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (dto.role !== undefined) assertMayAssignRole(actorRole, dto.role);
    // A staff account never becomes a portal login or the other way round:
    // one is tied to a customer, the other to the company.
    if (
      dto.role !== undefined &&
      dto.role !== user.role.name &&
      (dto.role === RoleName.CUSTOMER || user.role.name === RoleName.CUSTOMER)
    ) {
      throw new BadRequestException(
        'A portal login and a staff account cannot be converted into each other',
      );
    }
    if (
      user.role.name === RoleName.SENIOR_MANAGEMENT &&
      actorRole !== RoleName.SENIOR_MANAGEMENT
    ) {
      throw new ForbiddenException(
        'Only senior management can change a senior manager account',
      );
    }

    const losingAdmin =
      user.role.name === RoleName.SENIOR_MANAGEMENT &&
      ((dto.role !== undefined && dto.role !== RoleName.SENIOR_MANAGEMENT) ||
        dto.isActive === false);

    if (losingAdmin) {
      if (userId === actorId) {
        throw new BadRequestException(
          'You cannot remove your own administrator access',
        );
      }
      const remaining = await this.prisma.user.count({
        where: {
          isActive: true,
          role: { name: RoleName.SENIOR_MANAGEMENT },
          id: { not: userId },
        },
      });
      if (remaining === 0) {
        throw new BadRequestException(
          'This is the last active senior manager — promote someone else first',
        );
      }
    }

    const role = dto.role
      ? await this.prisma.role.findUnique({ where: { name: dto.role } })
      : null;
    if (dto.role && !role) throw new BadRequestException('No such role');

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.fullName ? { fullName: dto.fullName } : {}),
        ...(role ? { roleId: role.id } : {}),
        ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        ...(dto.branchId === undefined
          ? {}
          : { branchId: dto.branchId || null }),
      },
      include: { role: true, branch: true },
    });

    // A deactivated account keeps a live refresh token otherwise, and would
    // stay signed in until it expired on its own.
    if (dto.isActive === false) await this.revokeAllForUser(userId);

    return {
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: updated.role.name,
      isActive: updated.isActive,
      branch: updated.branch,
    };
  }

  private async issueSession(user: UserWithRole) {
    const payload: JwtPayload = {
      sub: user.id,
      role: user.role.name as JwtPayload['role'],
    };
    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: ACCESS_TOKEN_TTL,
    });

    const rawRefreshToken = randomBytes(48).toString('hex');
    const created = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(rawRefreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
      },
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      refreshTokenId: created.id,
      refreshTokenMaxAgeMs: REFRESH_TOKEN_TTL_MS,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role.name,
        branch: user.branch ?? null,
        customer: user.customer
          ? { id: user.customer.id, name: user.customer.name }
          : null,
        permissions: await this.permissionsFor(user),
      },
    };
  }

  private async revokeAllForUser(userId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private hashToken(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
  }
}

function assertMayAssignRole(actorRole: RoleName, role: RoleName) {
  if (
    role === RoleName.SENIOR_MANAGEMENT &&
    actorRole !== RoleName.SENIOR_MANAGEMENT
  ) {
    throw new ForbiddenException(
      'Only senior management can grant the senior management role',
    );
  }
}
