import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class ReviewDto {
  /** Note de la boutique, de 1 à 5 */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  shopRating: number;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  shopComment?: string;

  /** Note du livreur, de 1 à 5 (commandes livrées seulement) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  driverRating?: number;

  @IsOptional()
  @IsString()
  @Length(0, 500)
  driverComment?: string;
}

export class TrustListQuery {
  @IsIn(['shop', 'driver'])
  type: 'shop' | 'driver';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class HideReviewDto {
  @IsString()
  @Length(4, 300)
  reason: string;
}
