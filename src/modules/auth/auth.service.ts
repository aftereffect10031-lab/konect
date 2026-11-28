import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db, Exec } from '../../db/db.module';
import { GlobalRole, otpChallenges, refreshTokens, shopMembers, userRoles, users } from '../../db/schema';
import { AppError, Errors } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { generateOtp, hashOtp, hashToken, newRefreshToken, safeEqualHex } from './otp';
import { loginCodeMail, MailService, normalizeEmail } from './mail';
import { LegalService } from '../legal/legal.module';

/** Les invitations d'équipe envoyées à ce numéro deviennent actives pour ce compte. */
export async function activateInvites(tx: Exec, userId: string, phone: string) {
  await tx
    .update(shopMembers)
    .set({ userId, status: 'active', updatedAt: new Date() })
    .where(and(eq(shopMembers.phone, phone), eq(shopMembers.status, 'invited')));
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly jwt: JwtService,
    private readonly mail: MailService,
    private readonly legal: LegalService,
  ) {}

  private emailOrFail(raw: string): string {
    const email = normalizeEmail(raw);
    if (!email) throw Errors.badRequest('EMAIL_INVALID', 'Adresse e-mail invalide.');
    return email;
  }

  /** Envoie un code de connexion à l'adresse e-mail, dans les limites par adresse et par réseau. */
  async requestOtp(rawEmail: string, ip: string | null) {
    const email = this.emailOrFail(rawEmail);
    const [existing] = await this.db.select({ status: users.status, reason: users.suspendedReason }).from(users).where(eq(users.email, email));
    if (existing?.status === 'suspended') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Ce compte est suspendu. Contactez le support pour contester la décision.', { reason: existing.reason });
    }

    const now = Date.now();
    const since = (seconds: number) => new Date(now - seconds * 1000);
    const [{ n: inWindow }] = await this.db
      .select({ n: count() })
      .from(otpChallenges)
      .where(and(eq(otpChallenges.email, email), gt(otpChallenges.createdAt, since(this.env.OTP_WINDOW_SECONDS))));
    const [{ n: inDay }] = await this.db
      .select({ n: count() })
      .from(otpChallenges)
      .where(and(eq(otpChallenges.email, email), gt(otpChallenges.createdAt, since(86400))));
    if (inWindow >= this.env.OTP_MAX_PER_WINDOW || inDay >= this.env.OTP_MAX_PER_DAY) {
      throw Errors.tooMany('OTP_RATE_LIMITED', 'Trop de codes demandés pour cette adresse. Réessayez plus tard.', {
        retryAfterSeconds: inDay >= this.env.OTP_MAX_PER_DAY ? 86400 : this.env.OTP_WINDOW_SECONDS,
      });
    }
    if (ip) {
      const [{ n: fromIp }] = await this.db
        .select({ n: count() })
        .from(otpChallenges)
        .where(and(eq(otpChallenges.ip, ip), gt(otpChallenges.createdAt, since(3600))));
      if (fromIp >= this.env.OTP_MAX_PER_IP_PER_HOUR) throw Errors.tooMany('OTP_RATE_LIMITED', 'Trop de codes demandés depuis ce réseau. Réessayez plus tard.');
    }

    const code = generateOtp();
    const [challenge] = await this.db
      .insert(otpChallenges)
      .values({ email, codeHash: hashOtp(this.env.OTP_PEPPER, email, code), expiresAt: new Date(now + this.env.OTP_TTL_SECONDS * 1000), ip })
      .returning({ id: otpChallenges.id });
    const minutes = Math.round(this.env.OTP_TTL_SECONDS / 60);
    try {
      await this.mail.send(loginCodeMail(email, code, minutes));
    } catch (err) {
      // Code jamais parti : il ne doit ni servir ni compter dans les limites de la personne.
      await this.db.delete(otpChallenges).where(eq(otpChallenges.id, challenge.id));
      throw err;
    }
    return { email, expiresInSeconds: this.env.OTP_TTL_SECONDS };
  }

  /** Vérifie le code, crée le compte au premier passage (inscription) et ouvre une session. */
  async verifyOtp(rawEmail: string, code: string, userAgent: string | null, acceptTerms = false) {
    const termsVersion = await this.legal.termsVersion();
    const email = this.emailOrFail(rawEmail);
    const [challenge] = await this.db
      .select()
      .from(otpChallenges)
      .where(and(eq(otpChallenges.email, email), isNull(otpChallenges.consumedAt)))
      .orderBy(desc(otpChallenges.createdAt))
      .limit(1);
    if (!challenge) throw Errors.badRequest('OTP_INVALID', 'Code invalide. Demandez un nouveau code.');
    if (challenge.expiresAt.getTime() <= Date.now()) throw Errors.badRequest('OTP_EXPIRED', 'Ce code a expiré. Demandez un nouveau code.');

    // Le compteur d'essais est incrémenté de façon atomique avant la comparaison.
    const [attempt] = await this.db
      .update(otpChallenges)
      .set({ attempts: sql`${otpChallenges.attempts} + 1` })
      .where(and(eq(otpChallenges.id, challenge.id), isNull(otpChallenges.consumedAt), lt(otpChallenges.attempts, this.env.OTP_MAX_ATTEMPTS)))
      .returning({ attempts: otpChallenges.attempts });
    if (!attempt) throw Errors.tooMany('OTP_TOO_MANY_ATTEMPTS', 'Trop d’essais pour ce code. Demandez un nouveau code.');

    if (!safeEqualHex(challenge.codeHash, hashOtp(this.env.OTP_PEPPER, email, code))) {
      const left = this.env.OTP_MAX_ATTEMPTS - attempt.attempts;
      if (left <= 0) throw Errors.tooMany('OTP_TOO_MANY_ATTEMPTS', 'Trop d’essais pour ce code. Demandez un nouveau code.');
      throw Errors.badRequest('OTP_INVALID', 'Code incorrect.', { attemptsLeft: left });
    }

    return this.db.transaction(async (tx) => {
      const consumed = await tx
        .update(otpChallenges)
        .set({ consumedAt: new Date() })
        .where(and(eq(otpChallenges.id, challenge.id), isNull(otpChallenges.consumedAt)))
        .returning({ id: otpChallenges.id });
      if (!consumed.length) throw Errors.badRequest('OTP_INVALID', 'Ce code a déjà été utilisé.');

      const inserted = await tx.insert(users).values({ email }).onConflictDoNothing().returning({ id: users.id });
      let [user] = await tx.select().from(users).where(eq(users.email, email));
      if (user.status === 'suspended') {
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Ce compte est suspendu.', { reason: user.suspendedReason });
      }
      // Case cochée à la connexion : l'acceptation des conditions en vigueur est enregistrée, avec sa version.
      if (acceptTerms && user.termsVersion !== termsVersion) {
        [user] = await tx.update(users).set({ termsAcceptedAt: new Date(), termsVersion, updatedAt: new Date() }).where(eq(users.id, user.id)).returning();
      }
      await tx.insert(userRoles).values({ userId: user.id, role: 'client' }).onConflictDoNothing();
      // Les invitations d'employés envoyées au numéro de ce compte deviennent actives.
      if (user.phone) await activateInvites(tx, user.id, user.phone);

      const tokens = await this.issue(user.id, userAgent, undefined, tx);
      const roles = (await tx.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, user.id))).map((r) => r.role as GlobalRole);
      return {
        ...tokens,
        isNewUser: inserted.length > 0,
        user: {
          id: user.id,
          email: user.email,
          phone: formatBeninPhone(user.phone),
          fullName: user.fullName,
          accountType: user.accountType,
          roles,
          profileComplete: Boolean(user.fullName && user.phone),
          termsAccepted: Boolean(user.termsAcceptedAt) && user.termsVersion === termsVersion,
        },
      };
    });
  }

  /**
   * Renouvelle la session. Chaque jeton ne sert qu'une fois : un jeton déjà utilisé révèle un vol
   * et révoque toute la famille de sessions.
   */
  async refresh(raw: string, userAgent: string | null): Promise<SessionTokens> {
    const hash = hashToken(raw);
    const [token] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hash)).limit(1);
    if (!token) throw new AppError(401, 'TOKEN_INVALID', 'Session inconnue. Reconnectez-vous.');
    if (token.revokedAt) {
      await this.revokeFamily(token.familyId);
      throw new AppError(401, 'TOKEN_REUSED', 'Session déjà utilisée : par sécurité, toutes les sessions liées ont été fermées. Reconnectez-vous.');
    }
    if (token.expiresAt.getTime() <= Date.now()) throw new AppError(401, 'TOKEN_EXPIRED', 'Session expirée. Reconnectez-vous.');
    const [user] = await this.db.select({ status: users.status, reason: users.suspendedReason }).from(users).where(eq(users.id, token.userId));
    if (user?.status !== 'active') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Ce compte est suspendu.', { reason: user?.reason });

    return this.db.transaction(async (tx) => {
      const tokens = await this.issue(token.userId, userAgent, token.familyId, tx);
      const used = await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), replacedById: tokens.rowId })
        .where(and(eq(refreshTokens.id, token.id), isNull(refreshTokens.revokedAt)))
        .returning({ id: refreshTokens.id });
      if (!used.length) throw new AppError(401, 'TOKEN_REUSED', 'Session déjà renouvelée. Reconnectez-vous.');
      const { rowId: _rowId, ...out } = tokens;
      return out;
    });
  }

  async logout(raw: string): Promise<void> {
    const [token] = await this.db.select({ familyId: refreshTokens.familyId }).from(refreshTokens).where(eq(refreshTokens.tokenHash, hashToken(raw)));
    if (token) await this.revokeFamily(token.familyId);
  }

  async revokeAllForUser(userId: string, exec: Exec = this.db): Promise<void> {
    await exec.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  }

  private async revokeFamily(familyId: string) {
    await this.db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  }

  private async issue(userId: string, userAgent: string | null, familyId: string | undefined, exec: Exec): Promise<SessionTokens & { rowId: string }> {
    const family = familyId ?? randomUUID();
    // fam : la famille de sessions, à laquelle se rattache la double vérification de l'équipe.
    const accessToken = await this.jwt.signAsync({ sub: userId, typ: 'access', fam: family }, { expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS });
    const refresh = newRefreshToken();
    const [row] = await exec
      .insert(refreshTokens)
      .values({
        userId,
        familyId: family,
        tokenHash: refresh.hash,
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86400_000),
        userAgent,
      })
      .returning({ id: refreshTokens.id });
    return { accessToken, refreshToken: refresh.raw, tokenType: 'Bearer', expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS, rowId: row.id };
  }
}
