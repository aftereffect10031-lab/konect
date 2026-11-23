import { Type } from 'class-transformer';
import { IsString, Length, ValidateNested } from 'class-validator';

export class PushKeysDto {
  @IsString()
  @Length(10, 200)
  p256dh: string;

  @IsString()
  @Length(8, 100)
  auth: string;
}

export class PushSubscriptionDto {
  /** Adresse fournie par le navigateur (PushSubscription.endpoint) */
  @IsString()
  @Length(20, 1000)
  endpoint: string;

  @ValidateNested()
  @Type(() => PushKeysDto)
  keys: PushKeysDto;
}

export class PushEndpointDto {
  @IsString()
  @Length(20, 1000)
  endpoint: string;
}
