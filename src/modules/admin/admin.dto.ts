import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { GLOBAL_ROLES } from '../../db/schema';
import { STAFF_ROLES } from '../../common/auth/permissions';

export class ReasonDto {
  /** Motif obligatoire, conservé dans le journal d'audit */
  @IsString()
  @Length(4, 500)
  reason: string;
}

export class ChangeEmailDto {
  /** Nouvelle adresse où recevoir les codes de connexion (personne qui a perdu l'accès à l'ancienne) */
  @IsEmail({}, { message: 'Adresse e-mail invalide.' })
  email: string;

  @IsString()
  @Length(4, 500)
  reason: string;
}

export class DecisionDto {
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  /** Obligatoire en cas de refus ; montré au demandeur */
  @IsOptional()
  @IsString()
  @Length(4, 500)
  reason?: string;
}

export class RoleChangeDto extends ReasonDto {
  @IsIn(STAFF_ROLES)
  role: string;

  @IsIn(['grant', 'revoke'])
  action: 'grant' | 'revoke';
}

export class AdminListQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @Length(1, 80) q?: string;
}

export class UserListQuery extends AdminListQuery {
  @IsOptional() @IsIn(GLOBAL_ROLES) role?: string;
  @IsOptional() @IsIn(['active', 'suspended']) status?: string;
}

export class ShopListQuery extends AdminListQuery {
  @IsOptional() @IsIn(['active', 'suspended']) status?: string;
  @IsOptional() @IsIn(['true', 'false']) verified?: 'true' | 'false';
}

export class VerificationQuery {
  @IsOptional() @IsIn(['shop', 'driver']) subjectType?: 'shop' | 'driver';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class AuditQuery {
  @IsOptional() @IsString() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @Length(1, 40) targetType?: string;
  @IsOptional() @IsString() @Length(1, 80) targetId?: string;
  @IsOptional() @IsUUID() actorId?: string;
  @IsOptional() @IsString() @Length(1, 80) action?: string;
}

const CODE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export class CreateZoneDto {
  /** Identifiant stable en minuscules, par exemple « porto-novo » */
  @Matches(CODE, { message: 'Code en minuscules, chiffres et tirets.' })
  @Length(2, 40)
  code: string;

  @IsString() @Length(2, 60) name: string;
  @IsString() @Length(2, 60) city: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) position?: number;
}

export class UpdateZoneDto {
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsString() @Length(2, 60) city?: string;
  /** false ferme la zone aux nouvelles adresses, boutiques et livreurs */
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10000) position?: number;
}

export class CreateCategoryDto {
  @Matches(CODE, { message: 'Code en minuscules, chiffres et tirets.' })
  @Length(2, 40)
  code: string;

  @IsString() @Length(2, 60) name: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) position?: number;
}

export class UpdateCategoryDto {
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10000) position?: number;
}

export class CreateCommissionRateDto extends ReasonDto {
  /** shop : commission prélevée sur les ventes ; driver : part retenue sur les courses */
  @IsIn(['shop', 'driver'])
  kind: 'shop' | 'driver';

  /** Taux en points de base : 1000 = 10 % */
  @IsInt()
  @Min(0)
  @Max(10000)
  rateBps: number;

  /** Date d'effet, maintenant par défaut ; jamais dans le passé */
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;
}
