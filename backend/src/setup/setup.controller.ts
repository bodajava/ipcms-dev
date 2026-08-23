import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../rate-limit/rate-limit.decorator';
import { SetupService } from './setup.service';
import { CompleteSetupDto } from './dto/complete-setup.dto';

// Every route here is @Public(): by construction there is no admin account
// yet to authenticate as before complete() has run, and after it has run,
// complete() itself refuses a second call — so authentication would guard
// nothing that isConfigured()/the transaction don't already guard.
@ApiTags('setup')
@Controller('setup')
export class SetupController {
  constructor(private readonly setupService: SetupService) {}

  @Public()
  @Get('status')
  @ApiOperation({
    summary: 'Whether the first-run wizard has completed',
  })
  async status() {
    return { configured: await this.setupService.isConfigured() };
  }

  @Public()
  @RateLimit(5, 60)
  @Post('complete')
  @ApiOperation({
    summary: 'Runs the first-run wizard: company profile + first admin account',
  })
  complete(@Body() dto: CompleteSetupDto) {
    return this.setupService.complete(dto);
  }
}
