import { Query, Resolver } from '@nestjs/graphql';
import { HealthService } from './health.service';
import { HealthStatusType } from './health.object-type';

@Resolver()
export class HealthResolver {
  constructor(private readonly healthService: HealthService) {}

  @Query(() => HealthStatusType)
  health(): Promise<HealthStatusType> {
    return this.healthService.check();
  }
}
