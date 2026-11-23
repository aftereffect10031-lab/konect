import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUrl, IsUUID, Length, Matches, Max, Min, ValidateIf } from 'class-validator';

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

const TWILIO_SID = /^AC[0-9a-fA-F]{32}$/;
const TWILIO_MG = /^MG[0-9a-fA-F]{32}$/;
/** Nom d'expéditeur (1 à 11 caractères, au moins une lettre) ou numéro international. */
const TWILIO_FROM = /^(\+[1-9]\d{6,14}|(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11})$/;

export class SmsSettingsDto {
  /** console : aucun envoi (développement) ; twilio : envoi réel */
  @IsIn(['console', 'twilio'])
  provider: 'console' | 'twilio';

  @ValidateIf((o) => o.provider === 'twilio')
  @Matches(TWILIO_SID, { message: 'Identifiant de compte Twilio attendu : AC suivi de 32 caractères.' })
  twilioAccountSid?: string;

  /** Laisser vide pour garder le jeton enregistré */
  @IsOptional()
  @IsString()
  @Length(16, 128)
  twilioAuthToken?: string;

  /** Nom d'expéditeur enregistré, par exemple KONECT, ou numéro +XXXXXXXX */
  @IsOptional()
  @Matches(TWILIO_FROM, { message: 'Expéditeur : nom de 11 caractères au plus avec au moins une lettre, ou numéro au format +XXXXXXXX.' })
  twilioFrom?: string;

  /** Service de messagerie Twilio (MG…), à la place de l'expéditeur */
  @IsOptional()
  @Matches(TWILIO_MG, { message: 'Service de messagerie attendu : MG suivi de 32 caractères.' })
  twilioMessagingServiceSid?: string;

  @IsString() @Length(4, 500) reason: string;
}

export class TestSmsDto {
  @IsString()
  @Length(8, 25)
  phone: string;
}
