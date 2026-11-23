import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, Length } from 'class-validator';
import { DRIVER_DOC_TYPES, PAYOUT_METHODS, VEHICLE_TYPES } from '../../db/schema';

export class CreateDriverProfileDto {
  /** moto, tricycle ou voiture */
  @IsIn(VEHICLE_TYPES)
  vehicleType: string;

  /** Immatriculation */
  @IsString()
  @Length(3, 20)
  plate: string;

  @IsString()
  @Length(2, 40)
  homeZoneCode: string;

  /** Zones où le livreur accepte des courses */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  zones: string[];

  /** Opérateur Mobile Money pour les gains : mtn, moov ou celtiis */
  @IsIn(PAYOUT_METHODS)
  payoutMethod: string;

  @IsString()
  @Length(8, 25)
  payoutNumber: string;
}

export class UpdateDriverProfileDto {
  @IsOptional() @IsIn(VEHICLE_TYPES) vehicleType?: string;
  @IsOptional() @IsString() @Length(3, 20) plate?: string;
  @IsOptional() @IsString() @Length(2, 40) homeZoneCode?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) zones?: string[];
  @IsOptional() @IsIn(PAYOUT_METHODS) payoutMethod?: string;
  @IsOptional() @IsString() @Length(8, 25) payoutNumber?: string;
}

export class UploadDriverDocumentDto {
  /** identity, driving_licence, vehicle_registration ou insurance */
  @IsIn(DRIVER_DOC_TYPES)
  docType: string;
}
