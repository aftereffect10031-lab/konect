import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { ORDER_STATUSES } from '../../db/schema';

export class MfaCodeDto {
  /** Code à 6 chiffres affiché par l'application d'authentification */
  @Matches(/^\d{6}$/, { message: 'Le code compte 6 chiffres.' })
  code: string;
}

export class SecurityPolicyDto {
  /** Double vérification obligatoire pour toute l'équipe */
  @IsBoolean()
  required: boolean;

  @IsString()
  @Length(4, 300)
  reason: string;
}

export class ReportQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsIn(['day', 'month', 'shop']) group?: 'day' | 'month' | 'shop';
}

class ListBase {
  @IsOptional() @IsString() @Length(1, 80) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class AdminOrdersQuery extends ListBase {
  /** Un statut de commande, ou « missing » pour les colis signalés absents */
  @IsOptional() @IsIn([...ORDER_STATUSES, 'missing']) status?: string;
}

export class DriversQuery extends ListBase {
  @IsOptional() @IsIn(['pending', 'verified', 'all']) state?: 'pending' | 'verified' | 'all';
}

export class ProductsQuery extends ListBase {
  @IsOptional() @IsIn(['active', 'hidden', 'archived', 'removed']) status?: string;
}
