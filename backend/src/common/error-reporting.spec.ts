import {
  BadRequestException,
  ConflictException,
  HttpStatus,
} from '@nestjs/common';
import { prismaErrorToHttp } from './error-reporting';

// Shaped like what the generated client throws through the MariaDB adapter
// (captured from a real P2000 and P2002), without needing a database.
function prismaError(code: string, meta: Record<string, unknown>) {
  return Object.assign(new Error(`Prisma ${code}`), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta,
  });
}

describe('prismaErrorToHttp — caller-caused database errors are 4xx, not faults', () => {
  it('turns a value too long for its column into a 400 naming the column', () => {
    const http = prismaErrorToHttp(
      prismaError('P2000', {
        modelName: 'Customer',
        driverAdapterError: {
          name: 'DriverAdapterError',
          cause: { kind: 'LengthMismatch', column: 'notes' },
        },
      }),
    );
    expect(http).toBeInstanceOf(BadRequestException);
    expect(http?.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(http?.message).toContain('"notes"');
  });

  it('still answers 400 when the column is not named', () => {
    const http = prismaErrorToHttp(prismaError('P2000', {}));
    expect(http).toBeInstanceOf(BadRequestException);
    expect(http?.message).toBe('A value entered is too long');
  });

  it('turns a unique-constraint clash into a 409', () => {
    const http = prismaErrorToHttp(
      prismaError('P2002', {
        modelName: 'Customer',
        driverAdapterError: {
          cause: {
            kind: 'UniqueConstraintViolation',
            constraint: { index: 'Customer_code_key' },
          },
        },
      }),
    );
    expect(http).toBeInstanceOf(ConflictException);
    expect(http?.getStatus()).toBe(HttpStatus.CONFLICT);
  });

  it('leaves every other error to be reported as a 500', () => {
    expect(prismaErrorToHttp(prismaError('P2034', {}))).toBeNull();
    expect(prismaErrorToHttp(new Error('boom'))).toBeNull();
    // A Node system error also has a string `code`; it is not a Prisma error.
    expect(
      prismaErrorToHttp(
        Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
      ),
    ).toBeNull();
    expect(prismaErrorToHttp('not an error')).toBeNull();
  });
});
