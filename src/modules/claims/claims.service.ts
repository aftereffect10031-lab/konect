import { InvoicesService } from '../invoices/invoices.service';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import { claims, CLAIM_REASONS, deliveries, orders, shopMembers, shops, users } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { adminRolesFor } from '../../common/auth/permissions';
import { Errors } from '../../common/errors';
import { FilesService, UploadedFileLike } from '../../common/files.service';
import { formatBeninPhone } from '../../common/phone';
import { pageLimit } from '../../common/util';
import { DeliveryService } from '../delivery/delivery.module';
import { ORDER_ACCOUNTS } from '../orders/orders.service';
import { TrustService } from '../trust/trust.service';
import { ACCOUNTS, LedgerService } from '../wallet/ledger.service';
import { ClaimDecisionDto, ClaimListQuery, CreateClaimDto } from './claims.dto';

type ClaimRow = typeof claims.$inferSelect;
type OrderRow = typeof orders.$inferSelect;

export const CLAIM_ACCOUNTS = {
  /** Remboursements pris en charge par KÓNÉCT (geste commercial) */
  expense: 'platform:expense:claims',
};

const REASON_LABEL: Record<(typeof CLAIM_REASONS)[number], string> = {
  not_received: 'Commande non reçue',
  damaged: 'Article abîmé',
  wrong_item: 'Mauvais article',
  missing_item: 'Article manquant',
  other: 'Autre problème',
};
const STATUS_LABEL: Record<string, string> = {
  open: 'En attente de la boutique',
  answered: 'Boutique a répondu, décision en cours',
  refunded: 'Remboursée',
  rejected: 'Refusée',
  withdrawn: 'Retirée',
};
const ACTIVE = ['open', 'answered'];

/**
 * Réclamations après une commande terminée. Le client signale un problème dans le délai prévu (72 h par défaut),
 * la boutique répond, l'équipe KÓNÉCT tranche : remboursement sur le portefeuille du client (payé par la boutique
 * ou par KÓNÉCT) ou refus. Pendant le délai, l'argent de la commande reste retenu sur le solde de la boutique.
 */
@Injectable()
export class ClaimsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: LedgerService,
    private readonly delivery: DeliveryService,
    private readonly files: FilesService,
    private readonly trust: TrustService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly invoices: InvoicesService,
  ) {}

  private async clientOrder(user: AuthUser, orderId: string) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, orderId));
    if (!o || o.clientId !== user.id) throw Errors.notFound('Commande');
    return o;
  }

  /** Après-vente d'une commande, vu par le client : réclamation possible ou en cours, avis donné ou à donner. */
  async afterSale(user: AuthUser, orderId: string) {
    const o = await this.clientOrder(user, orderId);
    const { claimWindowHours } = await this.delivery.delays();
    const [claim] = await this.db.select().from(claims).where(eq(claims.orderId, orderId));
    const done = ['delivered', 'collected'].includes(o.status) && o.completedAt;
    const deadline = done ? new Date(o.completedAt!.getTime() + claimWindowHours * 3_600_000) : null;
    const review = await this.trust.reviewOf(orderId);
    const [d] = await this.db
      .select({ driverId: deliveries.driverId })
      .from(deliveries)
      .where(and(eq(deliveries.orderId, orderId), eq(deliveries.status, 'delivered')));
    return {
      claim: claim ? this.view(claim) : null,
      canClaim: Boolean(done && !claim && deadline! > new Date()),
      claimDeadline: deadline,
      claimWindowHours,
      review,
      canReview: Boolean(done && !review.shop),
      canRateDriver: Boolean(d?.driverId),
      reasons: CLAIM_REASONS.map((code) => ({ code, label: REASON_LABEL[code] })),
    };
  }

  async create(user: AuthUser, orderId: string, dto: CreateClaimDto, ip: string | null) {
    const o = await this.clientOrder(user, orderId);
    if (!['delivered', 'collected'].includes(o.status) || !o.completedAt) {
      throw Errors.conflict('ORDER_NOT_COMPLETED', 'Une réclamation se fait sur une commande livrée ou retirée. Avant, annulez ou contactez la boutique.');
    }
    const { claimWindowHours } = await this.delivery.delays();
    if (Date.now() - o.completedAt.getTime() > claimWindowHours * 3_600_000) {
      throw Errors.conflict('CLAIM_WINDOW_CLOSED', `Les réclamations se font dans les ${claimWindowHours} heures qui suivent la commande.`);
    }
    const amount = dto.requestedAmount ?? o.total;
    if (amount > o.total) throw Errors.badRequest('CLAIM_AMOUNT_TOO_HIGH', `Le remboursement demandé ne peut dépasser ${o.total} FCFA.`);
    const [d] = await this.db.select({ driverId: deliveries.driverId }).from(deliveries).where(eq(deliveries.orderId, orderId));
    const row = await this.db.transaction(async (tx) => {
      const [{ n }] = (await tx.execute(sql`select nextval('claim_number_seq')::text as n`)).rows as { n: string }[];
      const inserted = await tx
        .insert(claims)
        .values({ number: `R${n}`, orderId, clientId: user.id, shopId: o.shopId, driverId: d?.driverId ?? null, reason: dto.reason, description: dto.description.trim(), requestedAmount: amount })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) throw Errors.conflict('CLAIM_EXISTS', 'Une réclamation existe déjà pour cette commande.');
      const c = inserted[0];
      await this.audit.log({ actorId: user.id, action: 'claim.opened', targetType: 'claim', targetId: c.id, ip, metadata: { orderId, reason: dto.reason, amount } }, tx);
      await this.notifyShop(tx, o.shopId, {
        kind: 'claim.opened',
        title: `Réclamation sur ${o.number}`,
        body: `${REASON_LABEL[dto.reason]} : répondez avant la décision de l’équipe KÓNÉCT.`,
        link: { orderId, claimId: c.id, url: `#/b/commande/${orderId}` },
      });
      await this.notifications.notifyRoles(
        adminRolesFor('claims.manage'),
        { kind: 'claim.opened', title: `Réclamation ${c.number}`, body: `${REASON_LABEL[dto.reason]} sur ${o.number}, ${amount} FCFA demandés.`, link: { claimId: c.id, url: '#/a/litiges' } },
        tx,
      );
      return c;
    });
    return this.view(row);
  }

  /** Photo de la réclamation (article abîmé, mauvais article…), privée : client, boutique concernée et équipe. */
  async addPhoto(user: AuthUser, orderId: string, file: UploadedFileLike | undefined) {
    await this.clientOrder(user, orderId);
    const [c] = await this.db.select().from(claims).where(eq(claims.orderId, orderId));
    if (!c) throw Errors.notFound('Réclamation');
    if (!ACTIVE.includes(c.status)) throw Errors.conflict('CLAIM_CLOSED', 'Cette réclamation est close.');
    const stored = await this.files.store(file, { ownerUserId: user.id, visibility: 'private', prefix: 'claims', allowed: ['image/jpeg', 'image/png', 'image/webp'] });
    const [u] = await this.db.update(claims).set({ photoFileId: stored.id, updatedAt: new Date() }).where(eq(claims.id, c.id)).returning();
    return this.view(u);
  }

  async withdraw(user: AuthUser, orderId: string, ip: string | null) {
    await this.clientOrder(user, orderId);
    const row = await this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(claims).where(eq(claims.orderId, orderId)).for('update');
      if (!c) throw Errors.notFound('Réclamation');
      if (!ACTIVE.includes(c.status)) throw Errors.conflict('CLAIM_CLOSED', 'Cette réclamation est déjà close.');
      const [u] = await tx.update(claims).set({ status: 'withdrawn', updatedAt: new Date() }).where(eq(claims.id, c.id)).returning();
      await this.audit.log({ actorId: user.id, action: 'claim.withdrawn', targetType: 'claim', targetId: c.id, ip }, tx);
      return u;
    });
    return this.view(row);
  }

  /* ---------- Boutique ---------- */

  async shopList(shopId: string, q: ClaimListQuery) {
    const rows = await this.db
      .select({ c: claims, number: orders.number })
      .from(claims)
      .innerJoin(orders, eq(orders.id, claims.orderId))
      .where(and(eq(claims.shopId, shopId), q.status ? eq(claims.status, q.status) : undefined))
      .orderBy(sql`case when ${claims.status} in ('open', 'answered') then 0 else 1 end`, desc(claims.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ c, number }) => ({ ...this.view(c), orderNumber: number }));
  }

  async forShopOrder(shopId: string, orderId: string) {
    const [c] = await this.db
      .select()
      .from(claims)
      .where(and(eq(claims.orderId, orderId), eq(claims.shopId, shopId)));
    return c ? this.view(c) : null;
  }

  async reply(shopId: string, claimId: string, actor: AuthUser, response: string, ip: string | null) {
    const row = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .select()
        .from(claims)
        .where(and(eq(claims.id, claimId), eq(claims.shopId, shopId)))
        .for('update');
      if (!c) throw Errors.notFound('Réclamation');
      if (!ACTIVE.includes(c.status)) throw Errors.conflict('CLAIM_CLOSED', 'Cette réclamation est close.');
      const now = new Date();
      const [u] = await tx.update(claims).set({ status: 'answered', shopResponse: response.trim(), shopRespondedAt: now, updatedAt: now }).where(eq(claims.id, claimId)).returning();
      await this.audit.log({ actorId: actor.id, action: 'claim.shop_replied', targetType: 'claim', targetId: claimId, ip }, tx);
      await this.notifications.notify(
        {
          userId: c.clientId,
          kind: 'claim.answered',
          title: `Réclamation ${c.number}`,
          body: 'La boutique a répondu. L’équipe KÓNÉCT va trancher.',
          link: { orderId: c.orderId, claimId, url: `#/commande/${c.orderId}` },
        },
        tx,
      );
      return u;
    });
    return this.view(row);
  }

  /* ---------- Équipe KÓNÉCT ---------- */

  async adminList(q: ClaimListQuery) {
    const rows = await this.db
      .select({ c: claims, number: orders.number, total: orders.total, shopName: shops.name, clientName: users.fullName, clientPhone: users.phone })
      .from(claims)
      .innerJoin(orders, eq(orders.id, claims.orderId))
      .innerJoin(shops, eq(shops.id, claims.shopId))
      .innerJoin(users, eq(users.id, claims.clientId))
      .where(q.status ? eq(claims.status, q.status) : undefined)
      .orderBy(sql`case when ${claims.status} in ('open', 'answered') then 0 else 1 end`, desc(claims.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ c, number, total, shopName, clientName, clientPhone }) => ({
      ...this.view(c),
      orderNumber: number,
      orderTotal: total,
      shopName,
      client: { name: clientName, phone: formatBeninPhone(clientPhone) },
    }));
  }

  async decide(claimId: string, actor: AuthUser, dto: ClaimDecisionDto, ip: string | null) {
    const row = await this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(claims).where(eq(claims.id, claimId)).for('update');
      if (!c) throw Errors.notFound('Réclamation');
      if (!ACTIVE.includes(c.status)) throw Errors.conflict('CLAIM_CLOSED', 'Cette réclamation est déjà tranchée.');
      const [o] = await tx.select().from(orders).where(eq(orders.id, c.orderId));
      const now = new Date();
      const note = dto.note.trim();
      if (dto.outcome === 'reject') {
        const [u] = await tx.update(claims).set({ status: 'rejected', decisionNote: note, decidedBy: actor.id, decidedAt: now, updatedAt: now }).where(eq(claims.id, claimId)).returning();
        await this.audit.log({ actorId: actor.id, action: 'claim.rejected', targetType: 'claim', targetId: claimId, reason: note, ip }, tx);
        await this.tell(tx, c, o, 'claim.rejected', `Réclamation ${c.number} refusée`, note);
        return u;
      }
      const amount = dto.amount!;
      if (amount > o.total) throw Errors.badRequest('REFUND_TOO_HIGH', `Le remboursement ne peut dépasser le total de la commande (${o.total} FCFA).`);
      await this.ledger.post(tx, {
        kind: 'claim.refund',
        reference: c.id,
        memo: `Remboursement réclamation ${c.number} (${o.number})`,
        createdBy: actor.id,
        lines: [
          dto.chargedTo === 'shop' ? { code: ORDER_ACCOUNTS.shop(o.shopId), kind: 'liability', amount } : { code: CLAIM_ACCOUNTS.expense, kind: 'expense', amount },
          { code: ACCOUNTS.userWallet(o.clientId), kind: 'liability', ownerUserId: o.clientId, amount: -amount },
        ],
      });
      const [u] = await tx
        .update(claims)
        .set({ status: 'refunded', refundAmount: amount, chargedTo: dto.chargedTo!, decisionNote: note, decidedBy: actor.id, decidedAt: now, updatedAt: now })
        .where(eq(claims.id, claimId))
        .returning();
      await this.audit.log({ actorId: actor.id, action: 'claim.refunded', targetType: 'claim', targetId: claimId, reason: note, ip, metadata: { amount, chargedTo: dto.chargedTo } }, tx);
      // Remboursement pris sur la boutique : la vente facturée est corrigée par une facture d'avoir.
      if (dto.chargedTo === 'shop') await this.invoices.enqueueCredit(tx, c.id, amount);
      await this.tell(tx, c, o, 'claim.refunded', `Réclamation ${c.number} : ${amount} FCFA remboursés`, `${note}${dto.chargedTo === 'shop' ? ' Le montant est retiré du solde de la boutique.' : ''}`);
      return u;
    });
    this.invoices.kick();
    return this.view(row);
  }

  private async tell(tx: Exec, c: ClaimRow, o: OrderRow, kind: string, title: string, body: string) {
    await this.notifications.notify({ userId: c.clientId, kind, title, body, link: { orderId: o.id, claimId: c.id, url: `#/commande/${o.id}` } }, tx);
    await this.notifyShop(tx, o.shopId, { kind, title, body, link: { orderId: o.id, claimId: c.id, url: `#/b/commande/${o.id}` } });
  }

  private async notifyShop(tx: Exec, shopId: string, n: { kind: string; title: string; body: string; link: Record<string, unknown> }) {
    const staff = await tx
      .select({ userId: shopMembers.userId })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, shopId), eq(shopMembers.status, 'active'), inArray(shopMembers.role, ['owner', 'manager']), isNotNull(shopMembers.userId)));
    for (const s of staff) await this.notifications.notify({ userId: s.userId!, ...n }, tx);
  }

  view(c: ClaimRow) {
    return {
      id: c.id,
      number: c.number,
      orderId: c.orderId,
      reason: c.reason,
      reasonLabel: REASON_LABEL[c.reason as (typeof CLAIM_REASONS)[number]],
      description: c.description,
      requestedAmount: c.requestedAmount,
      photoUrl: c.photoFileId ? `/v1/files/${c.photoFileId}` : null,
      status: c.status,
      statusLabel: STATUS_LABEL[c.status],
      shopResponse: c.shopResponse,
      shopRespondedAt: c.shopRespondedAt,
      refundAmount: c.refundAmount,
      chargedTo: c.chargedTo,
      decisionNote: c.decisionNote,
      decidedAt: c.decidedAt,
      createdAt: c.createdAt,
    };
  }
}
