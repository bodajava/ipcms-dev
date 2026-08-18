import { RoleName } from '../../generated/prisma/enums';

export interface JwtPayload {
  sub: string;
  role: RoleName;
}
