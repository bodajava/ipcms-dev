import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { OtpModule } from './otp/otp.module';

// JwtAuthGuard/PermissionsGuard are registered as APP_GUARD *here*, not in
// AppModule — they depend on JwtService, which only exists in this module's
// DI scope (from JwtModule.register below). Registering them as APP_GUARD
// from a module that doesn't provide their dependencies fails to resolve.
// PermissionsGuard's own dependency, PermissionsService, is global. Order
// matters: authentication first, then permissions.
@Module({
  imports: [JwtModule.register({}), RateLimitModule, OtpModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuthService],
})
export class AuthModule {}
