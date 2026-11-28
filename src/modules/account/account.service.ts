import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { addresses, claims, deliveries, driverPositions, driverProfiles, driverZones, notifications, orders, payouts, pushSubscriptions, refreshTokens, sessionMfa, shopMembers, shops, staffMfa, userRoles, users, walletDeposits, zones } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { LegalService } from '../legal/legal.module';
import { LedgerService } from '../wallet/ledger.service';
import { Errors } from '../../common/errors';
import { checkedLocation } from '../../common/location.dto';
import { formatBeninPhone, normalizeBeninPhone } from '../../common/phone';
import { activateInvites } from '../auth/auth.service';
import { decodeCursor, encodeCursor, pageLimit } from '../../common/util';
import { CreateAddressDto, UpdateAddressDto, UpdateMeDto } from './account.dto';

const MAX_ADDRESSES = 10;

@Injectable()
export class AccountService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly legal: LegalService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  async me(userId: string) {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw Errors.notFound('Compte');
    const roles = (await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map((r) => r.role);
    const memberships = await this.db
      .select({ shopId: shops.id, slug: shops.slug, name: shops.name, role: shopMembers.role, shopStatus: shops.status, verifiedAt: shops.verifiedAt })
      .from(shopMembers)
      .innerJoin(shops, eq(shops.id, shopMembers.shopId))
      .where(and(eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')))
      .orderBy(asc(shops.name));
    const [driver] = await this.db
      .select({ verifiedAt: driverProfiles.verifiedAt, vehicleType: driverProfiles.vehicleType })
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, userId));
    const [{ n: unread }] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return {
      id: user.id,
      phone: formatBeninPhone(user.phone),
      email: user.email,
      fullName: user.fullName,
      accountType: user.accountType,
      profileComplete: Boolean(user.fullName && user.phone),
      status: user.status,
      suspendedReason: user.status === 'suspended' ? user.suspendedReason : null,
      roles,
      shops: memberships.map((m) => ({ ...m, verified: Boolean(m.verifiedAt) })),
      driver: driver ? { vehicleType: driver.vehicleType, verified: Boolean(driver.verifiedAt) } : null,
      unreadNotifications: unread,
      billing: { name: user.billingName, ifu: user.billingIfu },
      terms: await this.termsState(user),
      createdAt: user.createdAt,
    };
  }

  private async termsState(user: { termsAcceptedAt: Date | null; termsVersion: string | null }) {
    const current = await this.legal.termsVersion();
    return { accepted: Boolean(user.termsAcceptedAt) && user.termsVersion === current, acceptedAt: user.termsAcceptedAt, acceptedVersion: user.termsVersion, currentVersion: current };
  }

  /** J'accepte les conditions d'utilisation et la politique de confidentialité dans leur version en vigueur. */
  async acceptTerms(userId: string, ip: string | null) {
    const version = await this.legal.termsVersion();
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ termsAcceptedAt: new Date(), termsVersion: version, updatedAt: new Date() }).where(eq(users.id, userId));
      await this.audit.log({ actorId: userId, action: 'terms.accepted', targetType: 'user', targetId: userId, ip, metadata: { version } }, tx);
    });
    return this.me(userId);
  }

  /**
   * Suppression de compte à la demande de la personne : refusée tant qu'il reste de l'argent, une commande, une course,
   * un retrait, une réclamation en cours ou une boutique à son nom. Les données personnelles sont effacées ;
   * les commandes, factures et écritures restent (obligations comptables), rattachées à un compte anonyme.
   */
  async deleteMe(userId: string, ip: string | null) {
    const blockers: string[] = [];
    await this.db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!user || user.deletedAt) throw Errors.notFound('Compte');
      const roles = (await tx.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map((r) => r.role);
      if (roles.some((r) => r !== 'client' && r !== 'driver')) blockers.push('Retirez d’abord vos rôles d’équipe KÓNÉCT (à demander à un administrateur).');
      const balance = await this.ledger.walletBalance(userId, tx);
      if (balance > 0) blockers.push(`Il reste ${balance} FCFA dans votre portefeuille : utilisez-les ou retirez-les d’abord.`);
      const [[activeOrder], [activeRun], [openPayout], [openClaim], [owned], [pendingDeposit]] = await Promise.all([
        tx.select({ id: orders.id }).from(orders).where(and(eq(orders.clientId, userId), inArray(orders.status, ['placed', 'accepted', 'ready', 'in_delivery']))).limit(1),
        tx.select({ id: deliveries.id }).from(deliveries).where(and(eq(deliveries.driverId, userId), inArray(deliveries.status, ['assigned', 'picked_up']))).limit(1),
        tx.select({ id: payouts.id }).from(payouts).where(and(or(eq(payouts.clientId, userId), eq(payouts.driverId, userId)), inArray(payouts.status, ['requested', 'sending']))).limit(1),
        tx.select({ id: claims.id }).from(claims).where(and(eq(claims.clientId, userId), inArray(claims.status, ['open', 'answered']))).limit(1),
        tx.select({ id: shopMembers.shopId }).from(shopMembers).where(and(eq(shopMembers.userId, userId), eq(shopMembers.role, 'owner'), eq(shopMembers.status, 'active'))).limit(1),
        tx.select({ id: walletDeposits.id }).from(walletDeposits).where(and(eq(walletDeposits.userId, userId), eq(walletDeposits.status, 'pending'))).limit(1),
      ]);
      if (activeOrder) blockers.push('Une commande est encore en cours : attendez qu’elle soit livrée ou annulée.');
      if (activeRun) blockers.push('Vous avez une course en cours : terminez-la ou rendez-la.');
      if (openPayout) blockers.push('Un retrait est en cours de traitement.');
      if (openClaim) blockers.push('Une réclamation est en cours d’examen.');
      if (owned) blockers.push('Une boutique est à votre nom : transmettez-la à un membre de l’équipe ou fermez-la d’abord.');
      if (pendingDeposit) blockers.push('Un dépôt Mobile Money est encore en attente de confirmation.');
      if (blockers.length) return;

      const now = new Date();
      await tx
        .update(users)
        .set({ phone: null, email: null, fullName: null, billingName: null, billingIfu: null, deletedAt: now, status: 'suspended', suspendedReason: 'Compte supprimé à la demande de la personne', suspendedAt: now, updatedAt: now })
        .where(eq(users.id, userId));
      await tx.update(refreshTokens).set({ revokedAt: now }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
      await tx.delete(addresses).where(eq(addresses.userId, userId));
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
      await tx.delete(notifications).where(eq(notifications.userId, userId));
      await tx.delete(driverPositions).where(eq(driverPositions.driverId, userId));
      await tx.delete(driverZones).where(eq(driverZones.driverId, userId));
      await tx.update(driverProfiles).set({ verifiedAt: null }).where(eq(driverProfiles.userId, userId));
      await tx.delete(shopMembers).where(eq(shopMembers.userId, userId));
      await tx.delete(sessionMfa).where(eq(sessionMfa.userId, userId));
      await tx.delete(staffMfa).where(eq(staffMfa.userId, userId));
      await this.audit.log({ actorId: userId, action: 'account.deleted', targetType: 'user', targetId: userId, ip }, tx);
    });
    if (blockers.length) throw Errors.conflict('ACCOUNT_NOT_DELETABLE', blockers[0], { reasons: blockers });
    return { deleted: true };
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    if (dto.fullName === undefined && dto.phone === undefined && dto.accountType === undefined && dto.billingName === undefined && dto.billingIfu === undefined) {
      throw Errors.badRequest('NOTHING_TO_UPDATE', 'Indiquez votre nom ou votre profil.');
    }
    const phone = dto.phone !== undefined ? normalizeBeninPhone(dto.phone) : undefined;
    if (phone === null) throw Errors.badRequest('PHONE_INVALID', 'Numéro invalide : 10 chiffres commençant par 01.');
    await this.db.transaction(async (tx) => {
      const [user] = await tx.select({ accountType: users.accountType, phone: users.phone }).from(users).where(eq(users.id, userId)).for('update');
      if (phone && phone !== user.phone) {
        const [other] = await tx.select({ id: users.id }).from(users).where(and(eq(users.phone, phone), ne(users.id, userId)));
        if (other) throw Errors.conflict('PHONE_TAKEN', 'Ce numéro est déjà utilisé par un autre compte.');
      }
      if (dto.accountType && dto.accountType !== user.accountType) {
        // Le profil ne change plus une fois utilisé : boutique, profil livreur, commande ou dépôt.
        const [[shop], [driver], [order], [deposit]] = await Promise.all([
          tx.select({ id: shopMembers.shopId }).from(shopMembers).where(eq(shopMembers.userId, userId)).limit(1),
          tx.select({ id: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1),
          tx.select({ id: orders.id }).from(orders).where(eq(orders.clientId, userId)).limit(1),
          tx.select({ id: walletDeposits.id }).from(walletDeposits).where(eq(walletDeposits.userId, userId)).limit(1),
        ]);
        if (shop || driver || order || deposit) {
          throw Errors.conflict('ACCOUNT_TYPE_LOCKED', 'Ce compte est déjà utilisé avec son profil actuel. Pour en changer, contactez le support.');
        }
      }
      await tx
        .update(users)
        .set({
          ...(dto.fullName !== undefined && { fullName: dto.fullName.trim() }),
          ...(phone && { phone }),
          ...(dto.accountType && { accountType: dto.accountType }),
          ...(dto.billingName !== undefined && { billingName: dto.billingName.trim() || null }),
          ...(dto.billingIfu !== undefined && { billingIfu: dto.billingIfu || null }),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
      if (phone && phone !== user.phone) {
        await this.audit.log({ actorId: userId, action: 'user.phone_set', targetType: 'user', targetId: userId, ip: null, metadata: { from: user.phone, to: phone } }, tx);
        // Les invitations d'équipe envoyées à ce numéro deviennent actives.
        await activateInvites(tx, userId, phone);
      }
    });
    return this.me(userId);
  }

  listAddresses(userId: string) {
    return this.db
      .select({
        id: addresses.id,
        label: addresses.label,
        zoneCode: addresses.zoneCode,
        zoneName: zones.name,
        city: zones.city,
        details: addresses.details,
        latitude: addresses.latitude,
        longitude: addresses.longitude,
        isDefault: addresses.isDefault,
        createdAt: addresses.createdAt,
      })
      .from(addresses)
      .innerJoin(zones, eq(zones.code, addresses.zoneCode))
      .where(eq(addresses.userId, userId))
      .orderBy(desc(addresses.isDefault), asc(addresses.createdAt));
  }

  private async activeZoneOrFail(code: string) {
    const [zone] = await this.db.select().from(zones).where(eq(zones.code, code));
    if (!zone || !zone.active) throw Errors.badRequest('ZONE_NOT_SERVED', 'Cette zone n’est pas desservie pour le moment.');
  }

  async createAddress(userId: string, dto: CreateAddressDto) {
    await this.activeZoneOrFail(dto.zoneCode);
    const location = checkedLocation(dto.location);
    return this.db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: count() }).from(addresses).where(eq(addresses.userId, userId));
      if (n >= MAX_ADDRESSES) throw Errors.conflict('ADDRESS_LIMIT', `Vous pouvez enregistrer ${MAX_ADDRESSES} adresses au plus.`);
      const makeDefault = dto.isDefault === true || n === 0;
      if (makeDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
      const [row] = await tx
        .insert(addresses)
        .values({ userId, label: dto.label.trim(), zoneCode: dto.zoneCode, details: dto.details.trim(), isDefault: makeDefault, ...location })
        .returning();
      return row;
    });
  }

  async updateAddress(userId: string, id: string, dto: UpdateAddressDto) {
    if (dto.zoneCode) await this.activeZoneOrFail(dto.zoneCode);
    const location = checkedLocation(dto.location);
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(addresses).where(and(eq(addresses.id, id), eq(addresses.userId, userId)));
      if (!current) throw Errors.notFound('Adresse');
      if (dto.isDefault === false && current.isDefault) {
        throw Errors.badRequest('DEFAULT_ADDRESS_REQUIRED', 'Choisissez une autre adresse par défaut plutôt que de retirer celle-ci.');
      }
      if (dto.isDefault === true) await tx.update(addresses).set({ isDefault: false }).where(and(eq(addresses.userId, userId), ne(addresses.id, id)));
      const [row] = await tx
        .update(addresses)
        .set({
          ...(dto.label !== undefined && { label: dto.label.trim() }),
          ...(dto.zoneCode !== undefined && { zoneCode: dto.zoneCode }),
          ...(dto.details !== undefined && { details: dto.details.trim() }),
          ...(dto.isDefault === true && { isDefault: true }),
          ...location,
        })
        .where(eq(addresses.id, id))
        .returning();
      return row;
    });
  }

  async deleteAddress(userId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const [removed] = await tx.delete(addresses).where(and(eq(addresses.id, id), eq(addresses.userId, userId))).returning();
      if (!removed) throw Errors.notFound('Adresse');
      if (removed.isDefault) {
        const [next] = await tx.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, userId)).orderBy(asc(addresses.createdAt)).limit(1);
        if (next) await tx.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next.id));
      }
    });
  }

  async notifications(userId: string, cursorRaw?: string, limitRaw?: number) {
    const limit = pageLimit(limitRaw);
    const cursor = decodeCursor(cursorRaw);
    const rows = await this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          cursor
            ? or(lt(notifications.createdAt, new Date(cursor.t)), and(eq(notifications.createdAt, new Date(cursor.t)), lt(notifications.id, cursor.id)))
            : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items: items.map(({ userId: _u, ...n }) => n),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async markRead(userId: string, id: string) {
    const [row] = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId), isNull(notifications.readAt)))
      .returning({ id: notifications.id });
    if (!row) {
      const [exists] = await this.db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
      if (!exists) throw Errors.notFound('Notification');
    }
  }
}
