import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { CLAIM_REASONS, CLAIM_STATUSES } from '../../db/schema';

export class CreateClaimDto {
  /** not_received (colis non reçu), damaged (abîmé), wrong_item (erreur d'article), missing_item (article manquant), other */
  @IsIn(CLAIM_REASONS)
  reason: (typeof CLAIM_REASONS)[number];

  /** Ce qui s'est passé, en quelques phrases */
  @IsString()
  @Length(10, 1000)
  description: string;

  /** Remboursement demandé, en FCFA ; au plus le total de la commande (par défaut, le total) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  requestedAmount?: number;
}

export class ClaimReplyDto {
  /** Réponse de la boutique, lue par le client et par l'équipe KÓNÉCT */
  @IsString()
  @Length(4, 1000)
  response: string;
}

export class ClaimDecisionDto {
  /** refund : rembourser le client sur son portefeuille ; reject : refuser la réclamation */
  @IsIn(['refund', 'reject'])
  outcome: 'refund' | 'reject';

  /** Montant remboursé (obligatoire pour refund), au plus le total de la commande */
  @ValidateIf((o: ClaimDecisionDto) => o.outcome === 'refund')
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount?: number;

  /** Qui paie le remboursement : la boutique (sur son solde) ou KÓNÉCT (geste commercial) */
  @ValidateIf((o: ClaimDecisionDto) => o.outcome === 'refund')
  @IsIn(['shop', 'platform'])
  chargedTo?: 'shop' | 'platform';

  /** Explication de la décision, envoyée au client et à la boutique */
  @IsString()
  @Length(4, 500)
  note: string;
}

export class ClaimListQuery {
  @IsOptional()
  @IsIn(CLAIM_STATUSES)
  status?: (typeof CLAIM_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
