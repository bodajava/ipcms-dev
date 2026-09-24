import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { StockAlertsController } from './stock-alerts.module';
import type { StockAlertsService } from './stock-alerts.service';

describe('StockAlertsController cron sweeps', () => {
  const sweep = jest.fn().mockResolvedValue({ ok: true });
  const controller = new StockAlertsController({
    sweep,
  } as unknown as StockAlertsService);
  const original = process.env.CRON_SECRET;

  afterEach(() => {
    sweep.mockClear();
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it('hides both routes when CRON_SECRET is unset', () => {
    delete process.env.CRON_SECRET;
    expect(() => controller.cronSweep('Bearer x')).toThrow(NotFoundException);
    expect(() => controller.sweep('x')).toThrow(NotFoundException);
  });

  it('accepts the Vercel Cron bearer token', async () => {
    process.env.CRON_SECRET = 's3cret';
    await expect(controller.cronSweep('Bearer s3cret')).resolves.toEqual({
      ok: true,
    });
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('rejects a wrong, missing or non-bearer token', () => {
    process.env.CRON_SECRET = 's3cret';
    expect(() => controller.cronSweep('Bearer nope')).toThrow(
      UnauthorizedException,
    );
    expect(() => controller.cronSweep(undefined)).toThrow(
      UnauthorizedException,
    );
    expect(() => controller.cronSweep('s3cret')).toThrow(UnauthorizedException);
    expect(sweep).not.toHaveBeenCalled();
  });
});
