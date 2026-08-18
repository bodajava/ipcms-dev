import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class HealthStatusType {
  @Field()
  status: string;

  @Field()
  postgres: boolean;

  @Field()
  redis: boolean;

  @Field()
  timestamp: string;
}
