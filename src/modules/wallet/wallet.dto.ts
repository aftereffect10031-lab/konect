import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

export class CreateDepositDto {
  /** Montant en FCFA, nombre entier */
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  amount: number;
}

export class WalletHistoryQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class DepositListQuery {
  @IsOptional() @IsIn(['pending', 'succeeded', 'failed']) status?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class FedaPaySettingsDto {
  /** sandbox pour les essais, live pour l'argent réel. La production n'accepte que live. */
  @IsIn(['sandbox', 'live'])
  environment: 'sandbox' | 'live';

  /** Clé secrète API (sk_sandbox_… ou sk_live_…). Laisser vide pour garder celle enregistrée. */
  @IsOptional()
  @IsString()
  @Length(10, 200)
  secretKey?: string;

  /** Secret du point de réception des notifications (wh_…). Laisser vide pour garder celui enregistré. */
  @IsOptional()
  @IsString()
  @Length(10, 200)
  webhookSecret?: string;

  /** Page où FedaPay renvoie la personne après le paiement (lien de retour vers l'application) */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['https', 'http'] })
  callbackUrl?: string | null;

  @IsString() @Length(4, 500) reason: string;
}

export class WalletSettingsDto {
  @IsBoolean() depositsEnabled: boolean;
  /** Dépôt minimum en FCFA */
  @IsInt() @Min(1) @Max(1_000_000) minDeposit: number;
  /** Dépôt maximum en FCFA */
  @IsInt() @Min(1) @Max(10_000_000) maxDeposit: number;
  /** Solde maximum d'un portefeuille en FCFA */
  @IsInt() @Min(1) @Max(50_000_000) maxBalance: number;
  @IsString() @Length(4, 500) reason: string;
}

/** Nom d'expéditeur (1 à 11 caractères, au moins une lettre) ou numéro international. */

export class MailSettingsDto {
  /** console : aucun envoi (développement) ; brevo : envoi réel par l'API Brevo */
  @IsIn(['console', 'brevo'])
  provider: 'console' | 'brevo';

  /** Adresse d'expédition, vérifiée chez Brevo */
  @ValidateIf((o) => o.provider === 'brevo')
  @IsEmail({}, { message: 'Adresse d’expédition invalide.' })
  from?: string;

  @IsOptional()
  @IsString()
  @Length(1, 60)
  fromName?: string;

  /** Clé d'API Brevo (xkeysib-…) ; laisser vide pour garder la clé enregistrée */
  @IsOptional()
  @IsString()
  @Length(20, 200)
  brevoApiKey?: string;

  @IsString() @Length(4, 500) reason: string;
}

export class TestMailDto {
  @IsEmail({}, { message: 'Adresse e-mail invalide.' })
  email: string;
}
