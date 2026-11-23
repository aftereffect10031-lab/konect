import { IsDateString, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { Delays, Tariff } from './pricing';

export class QuoteDto {
  @IsUUID()
  shopId: string;

  /** Une de mes adresses, avec épingle GPS */
  @IsUUID()
  addressId: string;
}

export class CreateTariffDto implements Tariff {
  /** Prix de départ en FCFA, qui couvre les kilomètres inclus */
  @IsInt() @Min(0) @Max(50_000) baseFee: number;
  /** Kilomètres compris dans le prix de départ */
  @IsNumber() @Min(0) @Max(50) includedKm: number;
  /** Prix de chaque kilomètre supplémentaire, en FCFA */
  @IsInt() @Min(0) @Max(5_000) perKmFee: number;
  /** Prix plancher d'une course */
  @IsInt() @Min(0) @Max(50_000) minFee: number;
  /** Prix plafond d'une course */
  @IsInt() @Min(0) @Max(100_000) maxFee: number;
  /** Arrondi au palier supérieur, par exemple 50 FCFA */
  @IsInt() @Min(1) @Max(1000) roundingStep: number;
  /** Coefficient de détour appliqué à la distance à vol d'oiseau, entre 1 et 3 */
  @IsNumber() @Min(1) @Max(3) roadFactor: number;
  /** Distance routière maximale d'une livraison, en km */
  @IsNumber() @Min(1) @Max(200) maxDistanceKm: number;

  @IsString() @Length(4, 500) reason: string;

  /** Date d'effet, maintenant par défaut ; jamais dans le passé */
  @IsOptional() @IsDateString() effectiveFrom?: string;
}

export class DelaysDto implements Delays {
  @IsInt() @Min(30) @Max(3600) driverInvitationSeconds: number;
  @IsInt() @Min(5) @Max(1440) preparationMinutes: number;
  @IsInt() @Min(0) @Max(240) pickupBufferMinutes: number;
  @IsNumber() @Min(5) @Max(80) averageSpeedKmh: number;
  @IsInt() @Min(1) @Max(720) claimWindowHours: number;
  /** Facultatif : la valeur en place est gardée si absente */
  @IsOptional() @IsInt() @Min(15) @Max(1440) missingReportMinutes: number;
  @IsString() @Length(4, 500) reason: string;
}
