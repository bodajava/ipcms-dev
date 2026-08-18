import { Query, Resolver } from '@nestjs/graphql';
import { HealthService } from './health.service';
import { HealthStatusType } from './health.object-type';
import { Public } from '../auth/decorators/public.decorator';

@Resolver()
export class HealthResolver {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Query(() => HealthStatusType)
  health(): Promise<HealthStatusType> {
    return this.healthService.check();
  }
}
