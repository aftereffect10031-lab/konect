import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';

export class ShopCategoryDto {
  /** Nom libre, par exemple « Soins du visage » */
  @IsString()
  @Length(2, 40)
  name: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  position?: number;
}

export class CreatePromotionDto {
  /** Texte affiché au client, par exemple « Black Friday » */
  @IsString()
  @Length(2, 40)
  label: string;

  /** percent : remise en % ; price : prix promotionnel d'un produit */
  @IsIn(['percent', 'price'])
  kind: 'percent' | 'price';

  /** Produit visé ; absent = toute la boutique (remise en % seulement) */
  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  percentOff?: number;

  /** Prix promotionnel en FCFA */
  @IsOptional()
  @IsInt()
  @Min(1)
  promoPrice?: number;

  /** Début, maintenant par défaut */
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  /** Fin de l'offre ; 90 jours au plus après le début */
  @IsDateString()
  endsAt: string;
}
