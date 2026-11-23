import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, exists, ilike, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import {
  auditLogs,
  categories,
  commissionRates,
  driverProfiles,
  products,
  shopMembers,
  shops,
  userRoles,
  users,
  verificationDocuments,
  zones,
} from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { Errors, requireReason } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { normalizeEmail } from '../auth/mail';
import { decodeCursor, encodeCursor, likePattern, pageLimit } from '../../common/util';
import { DOC_LABELS, SubjectType, VerificationService } from '../../common/verification.service';
import { AuthService } from '../auth/auth.service';
import { LedgerService } from '../wallet/ledger.service';
import {
  AuditQuery,
  CreateCategoryDto,
  CreateCommissionRateDto,
  CreateZoneDto,
  DecisionDto,
  RoleChangeDto,
  ShopListQuery,
  UpdateCategoryDto,
  UpdateZoneDto,
  UserListQuery,
  VerificationQuery,
} from './admin.dto';

const isStaff = (roles: string[]) => roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));

@Injectable()
export class AdminService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly verification: VerificationService,
    private readonly auth: AuthService,
    private readonly ledger: LedgerService,
  ) {}

  private async rolesOf(userId: string): Promise<string[]> {
    return (await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map((r) => r.role);
  }

  private async ownersOf(shopId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: shopMembers.userId })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, shopId), eq(shopMembers.role, 'owner'), eq(shopMembers.status, 'active'), isNotNull(shopMembers.userId)));
    return rows.map((r) => r.userId!);
  }

  /* ---------- Vérifications ---------- */

  /** File d'attente des pièces à contrôler, les plus anciennes d'abord. */
  async pendingVerifications(q: VerificationQuery) {
    const rows = await this.db
      .select({
        id: verificationDocuments.id,
        subjectType: verificationDocuments.subjectType,
        subjectId: verificationDocuments.subjectId,
        docType: verificationDocuments.docType,
        fileId: verificationDocuments.fileId,
        createdAt: verificationDocuments.createdAt,
        shopName: shops.name,
        shopSlug: shops.slug,
        driverName: users.fullName,
        driverPhone: users.phone,
      })
      .from(verificationDocuments)
      .leftJoin(shops, and(eq(verificationDocuments.subjectType, 'shop'), eq(shops.id, verificationDocuments.subjectId)))
      .leftJoin(users, and(eq(verificationDocuments.subjectType, 'driver'), eq(users.id, verificationDocuments.subjectId)))
      .where(and(eq(verificationDocuments.status, 'pending'), q.subjectType ? eq(verificationDocuments.subjectType, q.subjectType) : undefined))
      .orderBy(asc(verificationDocuments.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType,
      subjectId: r.subjectId,
      subjectName: r.subjectType === 'shop' ? r.shopName : r.driverName ?? (r.driverPhone ? formatBeninPhone(r.driverPhone) : null),
      shopSlug: r.shopSlug,
      docType: r.docType,
      docLabel: DOC_LABELS[r.docType],
      fileUrl: `/v1/files/${r.fileId}`,
      submittedAt: r.createdAt,
    }));
  }

  async decide(documentId: string, dto: DecisionDto, actor: AuthUser, ip: string | null) {
    const reason = dto.decision === 'reject' ? requireReason(dto.reason) : dto.reason?.trim() || null;
    return this.db.transaction(async (tx) => {
      const [doc] = await tx
        .update(verificationDocuments)
        .set({ status: dto.decision === 'approve' ? 'approved' : 'rejected', reviewedBy: actor.id, reviewedAt: new Date(), reason })
        .where(and(eq(verificationDocuments.id, documentId), eq(verificationDocuments.status, 'pending')))
        .returning();
      if (!doc) {
        const [exists] = await tx.select({ status: verificationDocuments.status }).from(verificationDocuments).where(eq(verificationDocuments.id, documentId));
        if (!exists) throw Errors.notFound('Document');
        throw Errors.conflict('DOC_ALREADY_DECIDED', 'Ce document a déjà été traité.');
      }
      const subject = doc.subjectType as SubjectType;
      const { newlyVerified } = dto.decision === 'approve' ? await this.verification.refresh(subject, doc.subjectId, tx) : { newlyVerified: false };
      await this.audit.log(
        {
          actorId: actor.id,
          action: dto.decision === 'approve' ? 'verification.document_approved' : 'verification.document_rejected',
          targetType: subject,
          targetId: doc.subjectId,
          reason,
          ip,
          metadata: { documentId, docType: doc.docType, subjectVerified: newlyVerified },
        },
        tx,
      );

      const recipients = subject === 'shop' ? await this.ownersOf(doc.subjectId) : [doc.subjectId];
      const label = DOC_LABELS[doc.docType];
      for (const userId of recipients) {
        await this.notifications.notify(
          dto.decision === 'approve'
            ? { userId, kind: 'verification.approved', title: 'Document accepté', body: `${label} : accepté.`, link: { subjectType: subject, subjectId: doc.subjectId } }
            : { userId, kind: 'verification.rejected', title: 'Document refusé', body: `${label} : ${reason}`, link: { subjectType: subject, subjectId: doc.subjectId } },
          tx,
        );
        if (newlyVerified) {
          await this.notifications.notify(
            subject === 'shop'
              ? { userId, kind: 'verification.complete', title: 'Boutique vérifiée', body: 'Votre boutique porte désormais le badge vérifié et peut apparaître sur la marketplace.', link: { shopId: doc.subjectId } }
              : { userId, kind: 'verification.complete', title: 'Profil livreur vérifié', body: 'Votre profil est vérifié. La réception de courses ouvrira avec le module livraison.' },
            tx,
          );
        }
      }
      return { id: doc.id, status: doc.status, reason: doc.reason, subjectVerified: newlyVerified || (await this.verification.status(subject, doc.subjectId, tx)).complete };
    });
  }

  /* ---------- Comptes ---------- */

  async users(q: UserListQuery) {
    const limit = pageLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db
      .select()
      .from(users)
      .where(
        and(
          q.q ? or(ilike(users.fullName, likePattern(q.q)), ilike(users.phone, likePattern(q.q.replace(/\s/g, ''))), ilike(users.email, likePattern(q.q.trim()))) : undefined,
          q.status ? eq(users.status, q.status) : undefined,
          q.role ? exists(this.db.select({ x: sql`1` }).from(userRoles).where(and(eq(userRoles.userId, users.id), eq(userRoles.role, q.role)))) : undefined,
          cursor ? or(lt(users.createdAt, new Date(cursor.t)), and(eq(users.createdAt, new Date(cursor.t)), lt(users.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const roleRows = page.length ? await this.db.select().from(userRoles).where(inArray(userRoles.userId, page.map((u) => u.id))) : [];
    const last = page[page.length - 1];
    return {
      items: page.map((u) => ({
        id: u.id,
        phone: formatBeninPhone(u.phone),
        email: u.email,
        fullName: u.fullName,
        accountType: u.accountType,
        status: u.status,
        suspendedReason: u.suspendedReason,
        roles: roleRows.filter((r) => r.userId === u.id).map((r) => r.role),
        createdAt: u.createdAt,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async user(userId: string) {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!u) throw Errors.notFound('Compte');
    const memberships = await this.db
      .select({ shopId: shops.id, name: shops.name, slug: shops.slug, role: shopMembers.role, status: shopMembers.status })
      .from(shopMembers)
      .innerJoin(shops, eq(shops.id, shopMembers.shopId))
      .where(eq(shopMembers.userId, userId));
    const [driver] = await this.db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    return {
      id: u.id,
      phone: formatBeninPhone(u.phone),
      email: u.email,
      fullName: u.fullName,
      accountType: u.accountType,
      status: u.status,
      suspendedReason: u.suspendedReason,
      suspendedAt: u.suspendedAt,
      roles: await this.rolesOf(userId),
      walletBalance: await this.ledger.walletBalance(userId),
      shops: memberships,
      driver: driver
        ? { vehicleType: driver.vehicleType, plate: driver.plate, verified: Boolean(driver.verifiedAt), verification: await this.verification.status('driver', userId) }
        : null,
      createdAt: u.createdAt,
    };
  }

  async suspendUser(userId: string, rawReason: string, actor: AuthUser, ip: string | null) {
    const reason = requireReason(rawReason);
    if (userId === actor.id) throw Errors.forbidden('Vous ne pouvez pas suspendre votre propre compte.');
    const targetRoles = await this.rolesOf(userId);
    if (isStaff(targetRoles) && !actor.roles.includes('admin')) throw Errors.forbidden('Seul un administrateur peut suspendre un compte de l’équipe.');
    await this.db.transaction(async (tx) => {
      const [u] = await tx
        .update(users)
        .set({ status: 'suspended', suspendedReason: reason, suspendedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(users.id, userId), eq(users.status, 'active')))
        .returning({ id: users.id });
      if (!u) {
        const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
        if (!exists) throw Errors.notFound('Compte');
        throw Errors.conflict('ALREADY_SUSPENDED', 'Ce compte est déjà suspendu.');
      }
      await this.auth.revokeAllForUser(userId, tx);
      await this.audit.log({ actorId: actor.id, action: 'user.suspended', targetType: 'user', targetId: userId, reason, ip }, tx);
    });
    return this.user(userId);
  }

  async reactivateUser(userId: string, rawReason: string, actor: AuthUser, ip: string | null) {
    const reason = requireReason(rawReason);
    await this.db.transaction(async (tx) => {
      const [u] = await tx
        .update(users)
        .set({ status: 'active', suspendedReason: null, suspendedAt: null, updatedAt: new Date() })
        .where(and(eq(users.id, userId), eq(users.status, 'suspended')))
        .returning({ id: users.id });
      if (!u) {
        const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId));
        if (!exists) throw Errors.notFound('Compte');
        throw Errors.conflict('NOT_SUSPENDED', 'Ce compte n’est pas suspendu.');
      }
      await this.audit.log({ actorId: actor.id, action: 'user.reactivated', targetType: 'user', targetId: userId, reason, ip }, tx);
      await this.notifications.notify({ userId, kind: 'account.reactivated', title: 'Compte réactivé', body: 'Votre compte KÓNÉCT est de nouveau actif.' }, tx);
    });
    return this.user(userId);
  }

  /** Changer l'adresse où arrivent les codes de connexion d'un compte (personne qui a perdu l'accès à son e-mail). */
  async changeEmail(userId: string, rawEmail: string, rawReason: string, actor: AuthUser, ip: string | null) {
    const reason = requireReason(rawReason);
    const email = normalizeEmail(rawEmail);
    if (!email) throw Errors.badRequest('EMAIL_INVALID', 'Adresse e-mail invalide.');
    await this.db.transaction(async (tx) => {
      const [u] = await tx.select({ id: users.id, email: users.email, deletedAt: users.deletedAt }).from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.deletedAt) throw Errors.notFound('Compte');
      const [other] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, email), sql`${users.id} <> ${userId}`));
      if (other) throw Errors.conflict('EMAIL_TAKEN', 'Cette adresse est déjà liée à un autre compte.');
      await tx.update(users).set({ email, updatedAt: new Date() }).where(eq(users.id, userId));
      await this.audit.log({ actorId: actor.id, action: 'user.email_changed', targetType: 'user', targetId: userId, reason, ip, metadata: { from: u.email, to: email } }, tx);
    });
    return this.user(userId);
  }

  async changeRole(userId: string, dto: RoleChangeDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    const [target] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!target) throw Errors.notFound('Compte');
    await this.db.transaction(async (tx) => {
      if (dto.action === 'grant') {
        const added = await tx.insert(userRoles).values({ userId, role: dto.role, grantedBy: actor.id }).onConflictDoNothing().returning();
        if (!added.length) throw Errors.conflict('ROLE_ALREADY_GRANTED', 'Ce compte a déjà ce rôle.');
      } else {
        if (dto.role === 'admin' && userId === actor.id) throw Errors.forbidden('Vous ne pouvez pas retirer votre propre rôle administrateur.');
        if (dto.role === 'admin') {
          // Verrou sur les lignes admin pour qu'il en reste toujours au moins un, même avec deux retraits simultanés.
          const admins = await tx.select({ userId: userRoles.userId }).from(userRoles).where(eq(userRoles.role, 'admin')).for('update');
          if (admins.length <= 1) throw Errors.conflict('LAST_ADMIN', 'Il doit rester au moins un administrateur.');
        }
        const removed = await tx.delete(userRoles).where(and(eq(userRoles.userId, userId), eq(userRoles.role, dto.role))).returning();
        if (!removed.length) throw Errors.conflict('ROLE_NOT_GRANTED', 'Ce compte n’a pas ce rôle.');
      }
      await this.audit.log(
        { actorId: actor.id, action: dto.action === 'grant' ? 'role.granted' : 'role.revoked', targetType: 'user', targetId: userId, reason, ip, metadata: { role: dto.role } },
        tx,
      );
    });
    return { userId, roles: await this.rolesOf(userId) };
  }

  /* ---------- Boutiques et catalogue ---------- */

  async shops(q: ShopListQuery) {
    const limit = pageLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db
      .select({
        shop: shops,
        products: sql<number>`(select count(*) from products p where p.shop_id = "shops"."id" and p.status = 'active')::int`,
        pendingDocuments: sql<number>`(select count(*) from verification_documents d where d.subject_type = 'shop' and d.subject_id = "shops"."id" and d.status = 'pending')::int`,
      })
      .from(shops)
      .where(
        and(
          q.q ? or(ilike(shops.name, likePattern(q.q)), ilike(shops.slug, likePattern(q.q))) : undefined,
          q.status ? eq(shops.status, q.status) : undefined,
          q.verified === 'true' ? isNotNull(shops.verifiedAt) : q.verified === 'false' ? isNull(shops.verifiedAt) : undefined,
          cursor ? or(lt(shops.createdAt, new Date(cursor.t)), and(eq(shops.createdAt, new Date(cursor.t)), lt(shops.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(desc(shops.createdAt), desc(shops.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(({ shop: s, products: p, pendingDocuments }) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        zoneCode: s.zoneCode,
        status: s.status,
        suspendedReason: s.suspendedReason,
        verified: Boolean(s.verifiedAt),
        marketplaceEnabled: s.marketplaceEnabled,
        activeProducts: p,
        pendingDocuments,
        createdAt: s.createdAt,
      })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.shop.createdAt.toISOString(), id: last.shop.id }) : null,
    };
  }

  async setShopStatus(shopId: string, target: 'active' | 'suspended', rawReason: string, actor: AuthUser, ip: string | null) {
    const reason = requireReason(rawReason);
    const from = target === 'suspended' ? 'active' : 'suspended';
    return this.db.transaction(async (tx) => {
      const [shop] = await tx
        .update(shops)
        .set(
          target === 'suspended'
            ? { status: 'suspended', suspendedReason: reason, suspendedAt: new Date(), updatedAt: new Date() }
            : { status: 'active', suspendedReason: null, suspendedAt: null, updatedAt: new Date() },
        )
        .where(and(eq(shops.id, shopId), eq(shops.status, from)))
        .returning();
      if (!shop) {
        const [exists] = await tx.select({ id: shops.id }).from(shops).where(eq(shops.id, shopId));
        if (!exists) throw Errors.notFound('Boutique');
        throw Errors.conflict(target === 'suspended' ? 'ALREADY_SUSPENDED' : 'NOT_SUSPENDED', target === 'suspended' ? 'Cette boutique est déjà suspendue.' : 'Cette boutique n’est pas suspendue.');
      }
      await this.audit.log({ actorId: actor.id, action: target === 'suspended' ? 'shop.suspended' : 'shop.reactivated', targetType: 'shop', targetId: shopId, reason, ip }, tx);
      for (const userId of await this.ownersOf(shopId)) {
        await this.notifications.notify(
          target === 'suspended'
            ? { userId, kind: 'shop.suspended', title: `${shop.name} est suspendue`, body: `Motif : ${reason}. Elle n’apparaît plus sur la marketplace.`, link: { shopId } }
            : { userId, kind: 'shop.reactivated', title: `${shop.name} est réactivée`, body: 'Votre boutique est de nouveau active.', link: { shopId } },
          tx,
        );
      }
      return { id: shop.id, status: shop.status, suspendedReason: shop.suspendedReason };
    });
  }

  /** Retrait par la modération : le produit sort du catalogue et la boutique ne peut plus le republier. */
  async moderateProduct(productId: string, action: 'remove' | 'restore', rawReason: string, actor: AuthUser, ip: string | null) {
    const reason = requireReason(rawReason);
    return this.db.transaction(async (tx) => {
      const [p] = await tx
        .update(products)
        .set(action === 'remove' ? { status: 'removed', removedReason: reason, updatedAt: new Date() } : { status: 'hidden', removedReason: null, updatedAt: new Date() })
        .where(and(eq(products.id, productId), action === 'remove' ? sql`${products.status} <> 'removed'` : eq(products.status, 'removed')))
        .returning();
      if (!p) {
        const [exists] = await tx.select({ id: products.id }).from(products).where(eq(products.id, productId));
        if (!exists) throw Errors.notFound('Produit');
        throw Errors.conflict('STATUS_UNCHANGED', action === 'remove' ? 'Ce produit est déjà retiré.' : 'Ce produit n’est pas retiré.');
      }
      await this.audit.log({ actorId: actor.id, action: action === 'remove' ? 'product.removed' : 'product.restored', targetType: 'product', targetId: productId, reason, ip }, tx);
      for (const userId of await this.ownersOf(p.shopId)) {
        await this.notifications.notify(
          action === 'remove'
            ? { userId, kind: 'product.removed', title: 'Produit retiré', body: `« ${p.name} » a été retiré du catalogue. Motif : ${reason}`, link: { shopId: p.shopId, productId } }
            : { userId, kind: 'product.restored', title: 'Produit rétabli', body: `« ${p.name} » est rétabli en brouillon : vous pouvez le republier.`, link: { shopId: p.shopId, productId } },
          tx,
        );
      }
      return { id: p.id, status: p.status, removedReason: p.removedReason };
    });
  }

  /* ---------- Référentiel ---------- */

  zones() {
    return this.db.select().from(zones).orderBy(asc(zones.position), asc(zones.name));
  }

  async createZone(dto: CreateZoneDto, actor: AuthUser, ip: string | null) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(zones).values({ code: dto.code, name: dto.name.trim(), city: dto.city.trim(), position: dto.position ?? 0 }).onConflictDoNothing().returning();
      if (!row) throw Errors.conflict('ZONE_EXISTS', 'Ce code de zone existe déjà.');
      await this.audit.log({ actorId: actor.id, action: 'zone.created', targetType: 'zone', targetId: row.code, ip, metadata: { ...row } }, tx);
      return row;
    });
  }

  async updateZone(code: string, dto: UpdateZoneDto, actor: AuthUser, ip: string | null) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.update(zones).set(dto).where(eq(zones.code, code)).returning();
      if (!row) throw Errors.notFound('Zone');
      await this.audit.log({ actorId: actor.id, action: 'zone.updated', targetType: 'zone', targetId: code, ip, metadata: { ...dto } }, tx);
      return row;
    });
  }

  categories() {
    return this.db.select().from(categories).orderBy(asc(categories.position), asc(categories.name));
  }

  async createCategory(dto: CreateCategoryDto, actor: AuthUser, ip: string | null) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(categories).values({ code: dto.code, name: dto.name.trim(), position: dto.position ?? 0 }).onConflictDoNothing().returning();
      if (!row) throw Errors.conflict('CATEGORY_EXISTS', 'Ce code de catégorie existe déjà.');
      await this.audit.log({ actorId: actor.id, action: 'category.created', targetType: 'category', targetId: row.code, ip, metadata: { ...row } }, tx);
      return row;
    });
  }

  async updateCategory(code: string, dto: UpdateCategoryDto, actor: AuthUser, ip: string | null) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.update(categories).set(dto).where(eq(categories.code, code)).returning();
      if (!row) throw Errors.notFound('Catégorie');
      await this.audit.log({ actorId: actor.id, action: 'category.updated', targetType: 'category', targetId: code, ip, metadata: { ...dto } }, tx);
      return row;
    });
  }

  /* ---------- Commissions ---------- */

  /** Taux en vigueur par type, puis tout l'historique. Aucun taux n'est fixé par défaut : il reste à valider. */
  async commissionRates() {
    const now = new Date();
    const history = await this.db
      .select({
        id: commissionRates.id,
        kind: commissionRates.kind,
        rateBps: commissionRates.rateBps,
        effectiveFrom: commissionRates.effectiveFrom,
        reason: commissionRates.reason,
        createdBy: commissionRates.createdBy,
        createdAt: commissionRates.createdAt,
      })
      .from(commissionRates)
      .orderBy(desc(commissionRates.effectiveFrom), desc(commissionRates.createdAt));
    const current = (kind: string) => history.find((h) => h.kind === kind && h.effectiveFrom <= now) ?? null;
    return { current: { shop: current('shop'), driver: current('driver') }, history };
  }

  async addCommissionRate(dto: CreateCommissionRateDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    if (effectiveFrom.getTime() < Date.now() - 60_000) {
      throw Errors.badRequest('EFFECTIVE_DATE_IN_PAST', 'Un taux ne peut pas prendre effet dans le passé : les commandes déjà passées gardent leur taux.');
    }
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(commissionRates).values({ kind: dto.kind, rateBps: dto.rateBps, effectiveFrom, createdBy: actor.id, reason }).returning();
      await this.audit.log(
        { actorId: actor.id, action: 'commission.rate_added', targetType: 'commission', targetId: row.id, reason, ip, metadata: { kind: dto.kind, rateBps: dto.rateBps, effectiveFrom } },
        tx,
      );
      return row;
    });
  }

  /* ---------- Audit ---------- */

  async auditLogs(q: AuditQuery) {
    const limit = pageLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db
      .select({ log: auditLogs, actorPhone: users.phone, actorName: users.fullName })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(
        and(
          q.targetType ? eq(auditLogs.targetType, q.targetType) : undefined,
          q.targetId ? eq(auditLogs.targetId, q.targetId) : undefined,
          q.actorId ? eq(auditLogs.actorId, q.actorId) : undefined,
          q.action ? eq(auditLogs.action, q.action) : undefined,
          cursor ? or(lt(auditLogs.createdAt, new Date(cursor.t)), and(eq(auditLogs.createdAt, new Date(cursor.t)), lt(auditLogs.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => ({ ...r.log, actor: r.log.actorId ? { id: r.log.actorId, name: r.actorName, phone: r.actorPhone ? formatBeninPhone(r.actorPhone) : null } : null })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.log.createdAt.toISOString(), id: last.log.id }) : null,
    };
  }

  /** Compteurs de la page d'accueil de la console. */
  async overview() {
    const [[{ n: pendingDocs }], [{ n: suspendedUsers }], [{ n: suspendedShops }], [{ n: verifiedShops }], [{ n: totalShops }]] = await Promise.all([
      this.db.select({ n: count() }).from(verificationDocuments).where(eq(verificationDocuments.status, 'pending')),
      this.db.select({ n: count() }).from(users).where(eq(users.status, 'suspended')),
      this.db.select({ n: count() }).from(shops).where(eq(shops.status, 'suspended')),
      this.db.select({ n: count() }).from(shops).where(isNotNull(shops.verifiedAt)),
      this.db.select({ n: count() }).from(shops),
    ]);
    return { pendingDocuments: pendingDocs, suspendedUsers, suspendedShops, verifiedShops, totalShops, generatedAt: new Date() };
  }
}

