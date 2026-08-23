import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class HealthStatusType {
  @Field()
  status: string;

  @Field()
  database: boolean;

  @Field()
  timestamp: string;
}
