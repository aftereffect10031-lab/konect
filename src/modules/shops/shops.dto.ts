import { Type } from 'class-transformer';
import {
  IsEmail,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SHOP_DOC_TYPES, SHOP_ROLES } from '../../db/schema';
import { LocationDto } from '../../common/location.dto';

/** Comptes publics de la boutique. Chaque champ est un lien complet ou, pour WhatsApp, un numéro. */
export class SocialsDto {
  @IsOptional() @IsString() @Length(0, 200) facebook?: string;
  @IsOptional() @IsString() @Length(0, 200) instagram?: string;
  @IsOptional() @IsString() @Length(0, 200) tiktok?: string;
  /** Numéro WhatsApp, au format béninois */
  @IsOptional() @IsString() @Length(0, 25) whatsapp?: string;
  @IsOptional() @IsString() @Length(0, 200) website?: string;
}

/** Plafond de prix d'un article : 100 millions de FCFA. */
export const MAX_PRICE = 100_000_000;

export class CreateShopDto {
  @IsString()
  @Length(2, 60)
  name: string;

  /** Activité principale, par exemple « Cosmétiques naturels » */
  @IsString()
  @Length(2, 60)
  activity: string;

  @IsString()
  @Length(2, 40)
  zoneCode: string;

  /** Numéro de contact de la boutique */
  @IsString()
  @Length(8, 25)
  phone: string;

  @IsOptional()
  @IsString()
  @Length(0, 1000)
  description?: string;

  /** Horaires en texte libre, par exemple « Lun–Sam 8h–19h » */
  @IsOptional()
  @IsString()
  @Length(0, 120)
  hours?: string;

  /** Épingle GPS du point de retrait ; nécessaire pour calculer les livraisons */
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationDto)
  location?: LocationDto;

  /** Repères pour venir à la boutique, par exemple « Face à la pharmacie Camp Guézo, 1er étage » */
  @IsOptional() @IsString() @Length(0, 300) addressDetails?: string;
  /** Réseaux sociaux affichés sur la fiche publique */
  @IsOptional() @ValidateNested() @Type(() => SocialsDto) socials?: SocialsDto;
  /** Le client peut venir chercher sa commande sur place */
  @IsOptional() @IsBoolean() pickupEnabled?: boolean;
}

export class UpdateShopDto {
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsString() @Length(2, 60) activity?: string;
  @IsOptional() @IsString() @Length(2, 40) zoneCode?: string;
  @IsOptional() @IsString() @Length(8, 25) phone?: string;
  @IsOptional() @IsString() @Length(0, 1000) description?: string;
  @IsOptional() @IsString() @Length(0, 120) hours?: string;
  /** false pour vendre uniquement hors marketplace (lien direct, réseaux sociaux) */
  @IsOptional() @IsBoolean() marketplaceEnabled?: boolean;
  /** Épingle GPS du point de retrait */
  @IsOptional() @ValidateNested() @Type(() => LocationDto) location?: LocationDto;

  /** Repères pour venir à la boutique, par exemple « Face à la pharmacie Camp Guézo, 1er étage » */
  @IsOptional() @IsString() @Length(0, 300) addressDetails?: string;
  /** Réseaux sociaux affichés sur la fiche publique */
  @IsOptional() @ValidateNested() @Type(() => SocialsDto) socials?: SocialsDto;
  /** Le client peut venir chercher sa commande sur place */
  @IsOptional() @IsBoolean() pickupEnabled?: boolean;
}

const ASSIGNABLE_ROLES = SHOP_ROLES.filter((r) => r !== 'owner');

export class InviteMemberDto {
  @IsString()
  @Length(8, 25)
  phone: string;

  /** manager, preparation, sales ou accounting */
  @IsIn(ASSIGNABLE_ROLES)
  role: string;

  /** Facultatif : adresse e-mail de la personne, pour lui envoyer l'invitation (numéro encore sans compte) */
  @IsOptional()
  @IsEmail({}, { message: 'Adresse e-mail invalide.' })
  email?: string;
}

export class UpdateMemberDto {
  @IsIn(ASSIGNABLE_ROLES)
  role: string;
}

export class UploadShopDocumentDto {
  /** manager_id, trade_register ou address_proof */
  @IsIn(SHOP_DOC_TYPES)
  docType: string;
}

export class VariantDto {
  /** Identifiant d'une déclinaison existante, à fournir pour la modifier */
  @IsOptional()
  @IsUUID()
  id?: string;

  /** Exemple : 250 ml, Taille M, Rouge */
  @IsString()
  @Length(1, 60)
  label: string;

  @IsOptional()
  @IsString()
  @Length(1, 60)
  sku?: string;

  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stock: number;
}

export class CreateProductDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @IsString()
  @Length(2, 40)
  categoryCode: string;

  /** Catégorie créée par la boutique (GET /v1/shops/:shopId/categories) */
  @IsOptional()
  @IsUUID()
  shopCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string;

  /** Prix en FCFA, nombre entier */
  @IsInt()
  @Min(1)
  @Max(MAX_PRICE)
  price: number;

  /** Prix barré en FCFA, supérieur au prix */
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(MAX_PRICE)
  compareAtPrice?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200_000)
  weightGrams?: number | null;

  @IsOptional()
  @IsBoolean()
  fragile?: boolean;

  /** Groupe de taxe de la facture normalisée (A à F) ; absent : celui de la boutique */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(['A', 'B', 'C', 'D', 'E', 'F'])
  taxGroup?: string | null;

  /** active (visible) ou hidden (brouillon) */
  @IsOptional()
  @IsIn(['active', 'hidden'])
  status?: 'active' | 'hidden';

  /** Déclinaisons ; sans déclinaison, le produit en reçoit une seule nommée « Standard » avec le stock indiqué */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants?: VariantDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stock?: number;
}

export class UpdateProductDto {
  @IsOptional() @IsString() @Length(2, 120) name?: string;
  @IsOptional() @IsString() @Length(2, 40) categoryCode?: string;
  /** null pour retirer la catégorie de la boutique */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() shopCategoryId?: string | null;
  @IsOptional() @IsString() @Length(0, 4000) description?: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_PRICE) price?: number;
  /** null pour retirer le prix barré */
  @IsOptional() @IsInt() @Min(2) @Max(MAX_PRICE) compareAtPrice?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(200_000) weightGrams?: number | null;
  @IsOptional() @IsBoolean() fragile?: boolean;
  /** null : revenir au groupe de taxe de la boutique */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(['A', 'B', 'C', 'D', 'E', 'F']) taxGroup?: string | null;
  @IsOptional() @IsIn(['active', 'hidden', 'archived']) status?: 'active' | 'hidden' | 'archived';

  /** Liste complète des déclinaisons : celles absentes de la liste sont supprimées */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants?: VariantDto[];
}

export class ProductListQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsIn(['active', 'hidden', 'archived', 'removed']) status?: string;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class CatalogQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  /** Recherche dans le nom du produit et le nom de la boutique */
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @IsString() @Length(2, 40) category?: string;
  /** Zone de la boutique */
  @IsOptional() @IsString() @Length(2, 40) zone?: string;
  /** true pour masquer les produits en rupture */
  @IsOptional() @IsIn(['true', 'false']) available?: 'true' | 'false';
  /** Catégorie propre à une boutique (vitrine) */
  @IsOptional() @IsUUID() shopCategory?: string;
  /** true pour ne montrer que les produits en promotion */
  @IsOptional() @IsIn(['true', 'false']) onSale?: 'true' | 'false';
}
