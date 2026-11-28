import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { AccountType, GlobalRole } from '../../db/schema';
import { AdminPermission, adminRolesFor } from './permissions';

export const IS_PUBLIC = 'konect:isPublic';
export const ROLES = 'konect:roles';
export const ALLOW_SUSPENDED = 'konect:allowSuspended';

export interface AuthUser {
  id: string;
  /** Numéro du compte, renseigné à l'inscription (null tant que le profil n'est pas complété) */
  phone: string | null;
  email?: string | null;
  roles: GlobalRole[];
  status: 'active' | 'suspended';
  accountType: AccountType;
  /** Famille de sessions du jeton (double vérification de l'équipe) */
  familyId?: string | null;
  /** Conditions d'utilisation acceptées (au moins une fois) */
  termsAccepted?: boolean;
}

/** Point d'accès ouvert sans connexion. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Réservé aux rôles globaux listés. */
export const Roles = (...roles: GlobalRole[]) => SetMetadata(ROLES, roles);
/** Réservé aux rôles qui détiennent la permission d'administration. */
export const RequirePermission = (p: AdminPermission) => SetMetadata(ROLES, adminRolesFor(p));
/** Accessible même si le compte est suspendu (pour afficher le motif). */
export const AllowSuspended = () => SetMetadata(ALLOW_SUSPENDED, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return (ctx.switchToHttp().getRequest<Request & { user: AuthUser }>()).user;
});

export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  return ctx.switchToHttp().getRequest<Request>().ip ?? null;
});

export const UserAgent = createParamDecorator((_: unknown, ctx: ExecutionContext): string | null => {
  const ua = ctx.switchToHttp().getRequest<Request>().headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 200) : null;
});
