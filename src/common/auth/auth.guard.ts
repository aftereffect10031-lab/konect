import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { and, eq, gt } from 'drizzle-orm';
import type { Request } from 'express';
import { DB, Db } from '../../db/db.module';
import { GlobalRole, platformSettings, sessionMfa, staffMfa, userRoles, users } from '../../db/schema';
import { AppError, Errors } from '../errors';
import { ALLOW_SUSPENDED, AuthUser, IS_PUBLIC, ROLES } from './decorators';

/**
 * Vérifie le jeton d'accès, recharge l'utilisateur et ses rôles à chaque requête
 * (une suspension ou un retrait de rôle s'applique donc immédiatement), puis contrôle les rôles exigés.
 */
/** Réglage : double vérification obligatoire pour toute l'équipe */
export const STAFF_MFA_KEY = 'security.staff_mfa';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw Errors.unauthenticated();

    let payload: { sub?: string; typ?: string; fam?: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new AppError(401, 'TOKEN_INVALID', 'Session expirée ou invalide. Reconnectez-vous ou renouvelez la session.');
    }
    if (!payload.sub || payload.typ !== 'access') throw new AppError(401, 'TOKEN_INVALID', 'Jeton non reconnu.');

    const [user] = await this.db
      .select({ id: users.id, phone: users.phone, email: users.email, status: users.status, suspendedReason: users.suspendedReason, accountType: users.accountType, deletedAt: users.deletedAt, termsAcceptedAt: users.termsAcceptedAt })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);
    if (!user || user.deletedAt) throw Errors.unauthenticated();
    const roles = (await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, user.id))).map(
      (r) => r.role as GlobalRole,
    );
    req.user = { id: user.id, phone: user.phone, email: user.email, roles, status: user.status as AuthUser['status'], accountType: user.accountType as AuthUser['accountType'], familyId: payload.fam ?? null, termsAccepted: Boolean(user.termsAcceptedAt) };

    if (user.status === 'suspended' && !this.reflector.getAllAndOverride<boolean>(ALLOW_SUSPENDED, targets)) {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Votre compte est suspendu.', { reason: user.suspendedReason });
    }
    const needed = this.reflector.getAllAndOverride<GlobalRole[]>(ROLES, targets);
    if (needed?.length && !needed.some((r) => roles.includes(r))) throw Errors.forbidden();
    if ((req.originalUrl ?? req.url ?? '').split('?')[0].startsWith('/v1/admin')) await this.checkStaffMfa(user.id, payload.fam);
    return true;
  }

  /**
   * Administration : un membre de l'équipe qui a activé la double vérification doit l'avoir faite pour cette session.
   * Si le réglage « double vérification obligatoire » est actif, celui qui ne l'a pas encore activée doit le faire d'abord.
   */
  private async checkStaffMfa(userId: string, family: string | undefined) {
    const [mfa] = await this.db.select({ enabledAt: staffMfa.enabledAt }).from(staffMfa).where(eq(staffMfa.userId, userId));
    if (mfa?.enabledAt) {
      const [ok] = family
        ? await this.db
            .select({ f: sessionMfa.familyId })
            .from(sessionMfa)
            .where(and(eq(sessionMfa.familyId, family), eq(sessionMfa.userId, userId), gt(sessionMfa.expiresAt, new Date())))
        : [];
      if (!ok) throw new AppError(403, 'MFA_REQUIRED', 'Entrez le code à 6 chiffres de votre application d’authentification.');
      return;
    }
    const [policy] = await this.db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, STAFF_MFA_KEY));
    if ((policy?.value as { required?: boolean } | undefined)?.required) {
      throw new AppError(403, 'MFA_SETUP_REQUIRED', 'La double vérification est obligatoire pour l’équipe : activez-la dans la console d’administration.');
    }
  }
}
