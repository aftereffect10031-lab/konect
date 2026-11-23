import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';

export class CartLineDto {
  /** Déclinaison choisie (GET /v1/catalog/products/:id, champ variants) */
  @IsUUID()
  variantId: string;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;
}

export class CheckoutDto {
  /** Identifiant tiré au hasard par l'application pour ce panier : renvoyer le même rend la commande sans double paiement. */
  @IsUUID()
  checkoutId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CartLineDto)
  items: CartLineDto[];

  /** delivery : livraison à une adresse ; pickup : retrait en boutique */
  @IsIn(['delivery', 'pickup'])
  fulfillment: 'delivery' | 'pickup';

  /** Adresse de livraison, avec épingle GPS ; obligatoire pour une livraison */
  @IsOptional()
  @IsUUID()
  addressId?: string;

  /** Précision pour la boutique ou le livreur */
  @IsOptional()
  @IsString()
  @Length(0, 300)
  note?: string;
}

export class ReasonBodyDto {
  @IsString()
  @Length(4, 300)
  reason: string;
}

export class HandoverCodeDto {
  /** Code à 4 chiffres affiché dans l'application du client */
  @Matches(/^\d{4}$/, { message: 'Le code compte 4 chiffres.' })
  code: string;
  /** Comment le code a été obtenu : saisi à la main ou lu dans le QR du client */
  @IsOptional() @IsIn(['code', 'qr'])
  via?: 'code' | 'qr';
}

export class MissingReportDto {
  /** Précisions facultatives pour la boutique */
  @IsOptional() @IsString() @Length(0, 500)
  details?: string;
}

export class OrderListQuery {
  /** active : commandes en cours ; done : terminées ou annulées */
  @IsOptional() @IsIn(['active', 'done']) state?: 'active' | 'done';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class DriverLocationDto {
  @IsNumber() @Min(-90) @Max(90) latitude: number;
  @IsNumber() @Min(-180) @Max(180) longitude: number;
  /** Cap en degrés, 0 = nord */
  @IsOptional() @IsNumber() @Min(0) @Max(360) heading?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(200) speedKmh?: number;
  /** Précision du GPS en mètres */
  @IsOptional() @IsNumber() @Min(0) @Max(10000) accuracyM?: number;
}
