import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { EMCF_PAYMENT_TYPES, INVOICE_STATUSES, TAX_GROUPS, type InvoiceStatus } from '../../db/schema';

export class InvoicingSettingsDto {
  /** Identifiant fiscal unique de la boutique (13 chiffres) */
  @IsOptional()
  @Matches(/^\d{13}$/, { message: 'L’IFU compte 13 chiffres.' })
  ifu?: string;

  /** Registre du commerce, imprimé sur les factures */
  @IsOptional()
  @IsString()
  @Length(0, 60)
  rccm?: string;

  /** Activer la facture normalisée e-MECeF (exige l'IFU et le jeton) */
  @IsBoolean()
  emecef: boolean;

  /** Jeton API e-MECeF délivré par la DGI ; vide pour garder celui enregistré */
  @IsOptional()
  @IsString()
  @Length(20, 4000)
  token?: string;

  /** test : plateforme de test de la DGI (factures sans valeur) ; production : factures réelles */
  @IsIn(['test', 'production'])
  environment: 'test' | 'production';

  /** Groupe de taxe appliqué aux produits qui n'en ont pas */
  @IsIn(TAX_GROUPS)
  defaultTaxGroup: (typeof TAX_GROUPS)[number];

  /** Moyen de paiement déclaré sur la facture (le client paie en ligne par KÓNÉCT) */
  @IsIn(EMCF_PAYMENT_TYPES)
  paymentType: (typeof EMCF_PAYMENT_TYPES)[number];
}

export class InvoiceListQuery {
  @IsOptional()
  @IsIn(INVOICE_STATUSES)
  status?: InvoiceStatus;

  /** Factures d'une seule commande */
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
