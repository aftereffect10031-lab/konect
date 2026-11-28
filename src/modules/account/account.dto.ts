import { Type } from 'class-transformer';
import { Equals, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { ACCOUNT_TYPES, type AccountType } from '../../db/schema';
import { LocationDto } from '../../common/location.dto';

export class UpdateMeDto {
  /** Nom affiché aux boutiques et aux livreurs */
  @IsOptional()
  @IsString()
  @Length(2, 80)
  fullName?: string;

  /** Numéro de téléphone béninois (Mobile Money, livraisons) : demandé à l'inscription */
  @IsOptional()
  @IsString()
  @Length(8, 25)
  phone?: string;

  /**
   * Profil choisi à l'inscription : client, vendeur (seller) ou livreur (driver).
   * Modifiable tant que le compte n'a encore rien fait avec son profil actuel.
   */
  @IsOptional()
  @IsIn(ACCOUNT_TYPES)
  accountType?: AccountType;

  /** Nom à mettre sur mes factures (entreprise), vide pour reprendre mon nom */
  @IsOptional()
  @IsString()
  @Length(0, 100)
  billingName?: string;

  /** IFU de l'entreprise à mettre sur mes factures normalisées, vide pour l'enlever */
  @IsOptional()
  @Matches(/^(\d{13})?$/, { message: 'L’IFU compte 13 chiffres.' })
  billingIfu?: string;
}

export class DeleteAccountDto {
  /** Taper SUPPRIMER pour confirmer : la suppression est définitive. */
  @Equals('SUPPRIMER', { message: 'Tapez SUPPRIMER pour confirmer.' })
  confirm: string;
}

export class CreateAddressDto {
  /** Exemple : Maison, Bureau */
  @IsString()
  @Length(1, 40)
  label: string;

  /** Code d'une zone active (GET /v1/zones) */
  @IsString()
  @Length(2, 40)
  zoneCode: string;

  /** Repères utiles au livreur */
  @IsString()
  @Length(4, 300)
  details: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  /** Épingle GPS de l'adresse ; nécessaire pour calculer le prix de livraison */
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;
}

export class UpdateAddressDto {
  @IsOptional()
  @IsString()
  @Length(1, 40)
  label?: string;

  @IsOptional()
  @IsString()
  @Length(2, 40)
  zoneCode?: string;

  @IsOptional()
  @IsString()
  @Length(4, 300)
  details?: string;

  /** true pour en faire l'adresse par défaut */
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  /** Épingle GPS de l'adresse ; nécessaire pour calculer le prix de livraison */
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;
}

export class PageQuery {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class IdParam {
  @IsUUID()
  id: string;
}
