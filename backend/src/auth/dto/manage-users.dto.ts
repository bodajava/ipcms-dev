import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { RoleName } from '../../../generated/prisma/enums';

// Eight characters, matching the password-reset rule. Kept in one place so
// the two paths cannot drift into different minimums.
export const MIN_PASSWORD_LENGTH = 8;

export class CreateUserDto {
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() @MinLength(2) fullName: string;
  @ApiProperty({ enum: RoleName }) @IsEnum(RoleName) role: RoleName;
  @ApiProperty({ minLength: MIN_PASSWORD_LENGTH })
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  password: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ enum: RoleName })
  @IsEnum(RoleName)
  @IsOptional()
  role?: RoleName;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
  @ApiPropertyOptional()
  @IsString()
  @MinLength(2)
  @IsOptional()
  fullName?: string;
  @ApiPropertyOptional() @IsUUID() @IsOptional() branchId?: string;
}

export class ChangePasswordDto {
  // The current password is required even though the caller is authenticated:
  // it stops a borrowed unlocked session from being turned into a permanent
  // one, which is the whole point of asking.
  @ApiProperty() @IsString() currentPassword: string;
  @ApiProperty({ minLength: MIN_PASSWORD_LENGTH })
  @IsString()
  @MinLength(MIN_PASSWORD_LENGTH)
  newPassword: string;
}
