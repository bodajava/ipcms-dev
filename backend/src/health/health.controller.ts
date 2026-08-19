import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthService, HealthStatus } from './health.service';
import { EchoRequestDto } from './dto/echo-request.dto';
import { Public } from '../auth/decorators/public.decorator';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Postgres + Redis connectivity check' })
  @ApiOkResponse({ description: 'Service and dependency status' })
  check(): Promise<HealthStatus> {
    return this.healthService.check();
  }

  @Public()
  @Post('echo')
  @ApiOperation({
    summary:
      'Phase-1 wiring proof: echoes the payload back with a server timestamp',
  })
  echo(@Body() body: EchoRequestDto) {
    return { received: body, receivedAt: new Date().toISOString() };
  }
}
