import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { PAYOUT_METHODS, PAYOUT_STATUSES, type PayoutStatus } from '../../db/schema';

export class PayoutRequestDto {
  /** Montant à verser, en FCFA ; au plus le solde disponible */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amount: number;

  /** Opérateur Mobile Money : mtn, moov ou celtiis */
  @IsIn(PAYOUT_METHODS)
  method: (typeof PAYOUT_METHODS)[number];

  /** Numéro Mobile Money qui reçoit l'argent (10 chiffres commençant par 01) */
  @IsString()
  @Length(8, 20)
  phone: string;

  /** Nom du titulaire du compte Mobile Money ; par défaut, le nom de la personne qui demande */
  @IsOptional()
  @IsString()
  @Length(2, 80)
  recipientName?: string;
}

export class PayoutReasonDto {
  /** Motif, montré au demandeur */
  @IsString()
  @Length(4, 300)
  reason: string;
}

export class ManualPayoutDto {
  /** Référence du paiement fait hors de l'application (numéro de transaction Mobile Money, par exemple) */
  @IsString()
  @Length(3, 80)
  reference: string;
}

export class PayoutListQuery {
  @IsOptional()
  @IsIn(PAYOUT_STATUSES)
  status?: PayoutStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class PayoutSettingsDto {
  /** Montant minimum d'une demande de versement, en FCFA */
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(1_000_000)
  minAmount: number;

  /** Retrait minimum d'un remboursement par un client */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(1_000_000)
  clientMinAmount?: number;

  /** Plafond des retraits d'un client sur 24 heures */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(10_000_000)
  clientDailyMax?: number;

  /** Envoi automatique par FedaPay des retraits clients (MTN, Moov), sans attendre l'équipe */
  @IsOptional()
  @IsBoolean()
  autoSendClient?: boolean;

  /** Frais FedaPay sur les dépôts, en points de base (100 = 1 %), d'après votre contrat */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  depositFeeBps?: number;

  /** Frais FedaPay sur les versements et retraits, en points de base */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000)
  payoutFeeBps?: number;

  @IsString()
  @Length(4, 300)
  reason: string;
}

export class ClientWithdrawalDto {
  /** Montant à retirer, au plus l'argent remboursé encore sur le portefeuille */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amount: number;

  /** Opérateur du numéro du compte : mtn, moov ou celtiis */
  @IsIn(PAYOUT_METHODS)
  method: (typeof PAYOUT_METHODS)[number];
}
