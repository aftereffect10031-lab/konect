import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { deliveries, orders, reviews, shopMembers, shops, users } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { Errors, requireReason } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { pageLimit } from '../../common/util';

/** Un avis se donne dans les 30 jours qui suivent la fin de la commande. */
export const REVIEW_WINDOW_DAYS = 30;

export type TrustLevel = 'new' | 'excellent' | 'good' | 'fair' | 'watch';
const LEVEL_LABEL: Record<TrustLevel, string> = { new: 'Nouveau', excellent: 'Excellent', good: 'Bon', fair: 'Moyen', watch: 'À surveiller' };

export interface TrustStats {
  completed: number;
  rejected: number;
  upheldClaims: number;
  ratingSum: number;
  ratingCount: number;
}

/*
 * Score de confiance (TRUST), de 0 à 100, recalculé à chaque lecture à partir de faits vérifiables :
 *  - les notes des clients, lissées vers 4,2/5 tant qu'il y en a peu (moyenne bayésienne, poids 5) ;
 *  - pour une boutique, la part des commandes menées à bien plutôt que refusées ou jamais parties (colis signalé absent) ;
 *  - les réclamations tranchées en faveur du client, et pour un livreur les colis signalés absents alors qu'il les avait
 *    (chaque incident pèse trois commandes).
 * Boutique : 60 % notes, 25 % fiabilité, 15 % réclamations. Livreur : 75 % notes, 25 % réclamations.
 * En dessous de 3 commandes terminées, le niveau affiché est « Nouveau ».
 */
const PRIOR = 4.2;
const PRIOR_WEIGHT = 5;

export function trustScore(kind: 'shop' | 'driver', s: TrustStats) {
  const smoothed = (PRIOR * PRIOR_WEIGHT + s.ratingSum) / (PRIOR_WEIGHT + s.ratingCount);
  const ratingPart = (smoothed - 1) / 4;
  const reliability = s.completed + s.rejected === 0 ? 1 : s.completed / (s.completed + s.rejected);
  const claimsPart = s.completed === 0 ? 1 : Math.max(0, 1 - (3 * s.upheldClaims) / s.completed);
  const raw = kind === 'shop' ? 0.6 * ratingPart + 0.25 * reliability + 0.15 * claimsPart : 0.75 * ratingPart + 0.25 * claimsPart;
  const score = Math.max(0, Math.min(100, Math.round(raw * 100)));
  const level: TrustLevel = s.completed < 3 ? 'new' : score >= 85 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'fair' : 'watch';
  return {
    score,
    level,
    label: LEVEL_LABEL[level],
    rating: { average: s.ratingCount ? Math.round((s.ratingSum / s.ratingCount) * 10) / 10 : null, count: s.ratingCount },
    completedOrders: s.completed,
    upheldClaims: s.upheldClaims,
    ...(kind === 'shop' ? { rejectedOrders: s.rejected } : {}),
  };
}
export type Trust = ReturnType<typeof trustScore>;

@Injectable()
export class TrustService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async forShops(shopIds: string[]): Promise<Map<string, Trust>> {
    const out = new Map<string, Trust>();
    if (!shopIds.length) return out;
    const rows = await this.db.execute<{ id: string; completed: string; rejected: string; upheld: string; rsum: string; rcount: string }>(sql`
      select s.id,
        (select count(*) from orders o where o.shop_id = s.id and o.status in ('delivered', 'collected'))::text as completed,
        (select count(*) from orders o where o.shop_id = s.id and (o.status = 'rejected' or o.missing_stage = 'shop'))::text as rejected,
        (select count(*) from claims c where c.shop_id = s.id and c.status = 'refunded' and c.charged_to = 'shop')::text as upheld,
        (select coalesce(sum(r.rating), 0) from reviews r where r.shop_id = s.id and not r.hidden)::text as rsum,
        (select count(*) from reviews r where r.shop_id = s.id and not r.hidden)::text as rcount
      from shops s where s.id in (${sql.join(
        shopIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`);
    for (const r of rows.rows) {
      out.set(r.id, trustScore('shop', { completed: +r.completed, rejected: +r.rejected, upheldClaims: +r.upheld, ratingSum: +r.rsum, ratingCount: +r.rcount }));
    }
    return out;
  }

  async forDrivers(driverIds: string[]): Promise<Map<string, Trust>> {
    const out = new Map<string, Trust>();
    if (!driverIds.length) return out;
    const rows = await this.db.execute<{ id: string; completed: string; upheld: string; rsum: string; rcount: string }>(sql`
      select u.id,
        (select count(*) from deliveries d where d.driver_id = u.id and d.status = 'delivered')::text as completed,
        ((select count(*) from claims c where c.driver_id = u.id and c.status = 'refunded' and c.reason = 'not_received')
          + (select count(*) from orders o join deliveries d on d.order_id = o.id where d.driver_id = u.id and o.missing_stage = 'driver'))::text as upheld,
        (select coalesce(sum(r.rating), 0) from reviews r where r.driver_id = u.id and not r.hidden)::text as rsum,
        (select count(*) from reviews r where r.driver_id = u.id and not r.hidden)::text as rcount
      from users u where u.id in (${sql.join(
        driverIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`);
    for (const r of rows.rows) {
      out.set(r.id, trustScore('driver', { completed: +r.completed, rejected: 0, upheldClaims: +r.upheld, ratingSum: +r.rsum, ratingCount: +r.rcount }));
    }
    return out;
  }

  async shop(shopId: string) {
    return (await this.forShops([shopId])).get(shopId) ?? trustScore('shop', { completed: 0, rejected: 0, upheldClaims: 0, ratingSum: 0, ratingCount: 0 });
  }

  async driver(userId: string) {
    return (await this.forDrivers([userId])).get(userId) ?? trustScore('driver', { completed: 0, rejected: 0, upheldClaims: 0, ratingSum: 0, ratingCount: 0 });
  }

  async assertShopMember(shopId: string, userId: string) {
    const [m] = await this.db
      .select({ id: shopMembers.id })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, shopId), eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')));
    if (!m) throw Errors.notFound('Boutique');
  }

  /* ---------- Avis ---------- */

  /** Le client note la boutique et, pour une livraison, le livreur. Une seule fois par commande. */
  async review(user: AuthUser, orderId: string, dto: { shopRating: number; shopComment?: string; driverRating?: number; driverComment?: string }) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, orderId));
    if (!o || o.clientId !== user.id) throw Errors.notFound('Commande');
    if (!['delivered', 'collected'].includes(o.status) || !o.completedAt) throw Errors.conflict('ORDER_NOT_COMPLETED', 'Vous pourrez donner votre avis une fois la commande reçue.');
    if (Date.now() - o.completedAt.getTime() > REVIEW_WINDOW_DAYS * 86_400_000)
      throw Errors.conflict('REVIEW_WINDOW_CLOSED', `Les avis se donnent dans les ${REVIEW_WINDOW_DAYS} jours qui suivent la commande.`);
    const [d] = await this.db
      .select({ driverId: deliveries.driverId })
      .from(deliveries)
      .where(and(eq(deliveries.orderId, orderId), eq(deliveries.status, 'delivered')));
    if (dto.driverRating !== undefined && !d?.driverId) throw Errors.badRequest('NO_DRIVER', 'Cette commande n’a pas été livrée par un livreur.');
    await this.db.transaction(async (tx) => {
      const existing = await tx.select({ id: reviews.id }).from(reviews).where(eq(reviews.orderId, orderId));
      if (existing.length) throw Errors.conflict('REVIEW_EXISTS', 'Vous avez déjà donné votre avis sur cette commande.');
      await tx.insert(reviews).values({ orderId, authorId: user.id, targetType: 'shop', shopId: o.shopId, rating: dto.shopRating, comment: (dto.shopComment ?? '').trim() });
      if (dto.driverRating !== undefined && d?.driverId) {
        await tx.insert(reviews).values({ orderId, authorId: user.id, targetType: 'driver', driverId: d.driverId, rating: dto.driverRating, comment: (dto.driverComment ?? '').trim() });
      }
    });
    return this.reviewOf(orderId);
  }

  async reviewOf(orderId: string) {
    const rows = await this.db.select().from(reviews).where(eq(reviews.orderId, orderId));
    const pick = (t: string) => rows.find((r) => r.targetType === t);
    const view = (r?: typeof reviews.$inferSelect) => (r ? { rating: r.rating, comment: r.comment, createdAt: r.createdAt } : null);
    return { shop: view(pick('shop')), driver: view(pick('driver')) };
  }

  /** Derniers avis visibles d'une boutique, avec le prénom de l'auteur seulement. */
  async shopReviews(shopId: string, limitRaw?: number) {
    const rows = await this.db
      .select({ rating: reviews.rating, comment: reviews.comment, createdAt: reviews.createdAt, author: users.fullName })
      .from(reviews)
      .innerJoin(users, eq(users.id, reviews.authorId))
      .where(and(eq(reviews.shopId, shopId), eq(reviews.hidden, false)))
      .orderBy(desc(reviews.createdAt))
      .limit(pageLimit(limitRaw ?? 20));
    return rows.map((r) => ({ rating: r.rating, comment: r.comment, createdAt: r.createdAt, author: (r.author ?? 'Client').split(/\s+/)[0] }));
  }

  /* ---------- Équipe KÓNÉCT ---------- */

  /** Boutiques ou livreurs, du score le plus bas au plus haut : ceux à surveiller en premier. */
  async adminList(type: 'shop' | 'driver', limitRaw?: number) {
    const limit = pageLimit(limitRaw ?? 100);
    if (type === 'shop') {
      const list = await this.db.select({ id: shops.id, name: shops.name, slug: shops.slug, status: shops.status, verifiedAt: shops.verifiedAt }).from(shops).limit(500);
      const t = await this.forShops(list.map((s) => s.id));
      return list
        .map((s) => ({ id: s.id, name: s.name, slug: s.slug, status: s.status, verified: Boolean(s.verifiedAt), trust: t.get(s.id)! }))
        .sort((a, b) => a.trust.score - b.trust.score)
        .slice(0, limit);
    }
    const list = await this.db
      .select({ id: users.id, name: users.fullName, phone: users.phone, status: users.status })
      .from(users)
      .where(
        inArray(
          users.id,
          this.db
            .select({ id: deliveries.driverId })
            .from(deliveries)
            .where(sql`${deliveries.driverId} is not null`),
        ),
      )
      .limit(500);
    const t = await this.forDrivers(list.map((d) => d.id));
    return list
      .map((d) => ({ id: d.id, name: d.name, phone: formatBeninPhone(d.phone), status: d.status, trust: t.get(d.id)! }))
      .sort((a, b) => a.trust.score - b.trust.score)
      .slice(0, limit);
  }

  async hideReview(reviewId: string, actor: AuthUser, reasonRaw: string, ip: string | null) {
    const reason = requireReason(reasonRaw);
    const [r] = await this.db.update(reviews).set({ hidden: true }).where(eq(reviews.id, reviewId)).returning();
    if (!r) throw Errors.notFound('Avis');
    await this.audit.log({ actorId: actor.id, action: 'review.hidden', targetType: 'review', targetId: reviewId, reason, ip });
    return { hidden: true };
  }

  async adminReviews(limitRaw?: number) {
    const rows = await this.db
      .select({
        id: reviews.id,
        targetType: reviews.targetType,
        rating: reviews.rating,
        comment: reviews.comment,
        hidden: reviews.hidden,
        createdAt: reviews.createdAt,
        shopName: shops.name,
        author: users.fullName,
        orderNumber: orders.number,
      })
      .from(reviews)
      .innerJoin(users, eq(users.id, reviews.authorId))
      .innerJoin(orders, eq(orders.id, reviews.orderId))
      .leftJoin(shops, eq(shops.id, reviews.shopId))
      .orderBy(desc(reviews.createdAt))
      .limit(pageLimit(limitRaw ?? 50));
    return rows;
  }
}
