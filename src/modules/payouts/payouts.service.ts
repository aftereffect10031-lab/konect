import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db, Exec } from '../../db/db.module';
import { driverProfiles, PAYOUT_METHODS, payouts, PayoutStatus, shops, users } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { adminRolesFor } from '../../common/auth/permissions';
import { AppError, Errors, requireReason } from '../../common/errors';
import { formatBeninPhone, normalizeBeninPhone } from '../../common/phone';
import { SettingsService } from '../../common/settings.service';
import { pageLimit } from '../../common/util';
import { DeliveryService } from '../delivery/delivery.module';
import { FedaPayError, payoutOutcome } from '../wallet/fedapay';
import { feeOf, PROVIDER_FEES_ACCOUNT, PROVIDER_FEES_KEY, ProviderFees, providerFees } from '../wallet/fees';
import { ACCOUNTS, LedgerService, PostingLine } from '../wallet/ledger.service';
import { WalletService } from '../wallet/wallet.service';
import { ORDER_ACCOUNTS } from '../orders/orders.service';
import { PayoutListQuery, PayoutRequestDto, PayoutSettingsDto } from './payouts.dto';

export const PAYOUT_ACCOUNTS = {
  /** Argent mis de côté pendant le traitement d'une demande */
  pending: (payoutId: string) => `payout:${payoutId}:pending`,
  /** Versements payés hors de FedaPay par l'équipe (Mobile Money de la société, espèces…) */
  manual: 'platform:payouts:manual',
};
export const PAYOUT_SETTINGS_KEY = 'payouts.policy';
export interface PayoutPolicy {
  minAmount: number;
  /** Retraits des clients (argent remboursé) */
  clientMinAmount: number;
  clientDailyMax: number;
  autoSendClient: boolean;
}
export const DEFAULT_PAYOUT_POLICY: PayoutPolicy = { minAmount: 1000, clientMinAmount: 200, clientDailyMax: 200_000, autoSendClient: true };
/** Écritures qui créditent le portefeuille d'un argent que le client peut retirer : remboursements d'un colis absent ou d'une réclamation. */
export const WITHDRAWABLE_REFUND_KINDS = ['order.missing_refund', 'claim.refund'];

type PayoutRow = typeof payouts.$inferSelect;
export type Beneficiary = { type: 'shop'; shopId: string } | { type: 'driver'; userId: string } | { type: 'client'; userId: string };

const STATUS_LABEL: Record<PayoutStatus, string> = {
  requested: 'Demandé',
  sending: 'Envoi en cours',
  sent: 'Versé',
  failed: 'Échec de l’envoi',
  rejected: 'Refusé',
  cancelled: 'Annulé',
  paid_manually: 'Versé par l’équipe',
};

/**
 * Versements du solde des boutiques et des livreurs vers leur compte Mobile Money.
 * Demande → l'argent est mis de côté ; validation par l'équipe → envoi FedaPay ; confirmation → sortie du compte FedaPay.
 * Refus, annulation ou échec : l'argent revient au solde.
 */
@Injectable()
export class PayoutsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Payouts');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly ledger: LedgerService,
    private readonly wallet: WalletService,
    private readonly delivery: DeliveryService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.wallet.onPayoutEvent = (id) => this.syncByProvider(id);
    if (this.env.PAYOUT_SYNC_INTERVAL_MS > 0) {
      this.timer = setInterval(() => this.syncOpen().catch((e) => this.logger.error(`Relecture des versements : ${(e as Error).message}`)), this.env.PAYOUT_SYNC_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async policy(): Promise<PayoutPolicy & { fees: ProviderFees }> {
    return { ...DEFAULT_PAYOUT_POLICY, ...((await this.settings.get<Partial<PayoutPolicy>>(PAYOUT_SETTINGS_KEY)) ?? {}), fees: await providerFees(this.settings) };
  }

  async setPolicy(dto: PayoutSettingsDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    const before = await this.policy();
    const after: PayoutPolicy = {
      minAmount: dto.minAmount,
      clientMinAmount: dto.clientMinAmount ?? before.clientMinAmount,
      clientDailyMax: dto.clientDailyMax ?? before.clientDailyMax,
      autoSendClient: dto.autoSendClient ?? before.autoSendClient,
    };
    const fees: ProviderFees = { depositBps: dto.depositFeeBps ?? before.fees.depositBps, payoutBps: dto.payoutFeeBps ?? before.fees.payoutBps };
    await this.db.transaction(async (tx) => {
      await this.settings.set(PAYOUT_SETTINGS_KEY, after, actor.id, tx);
      await this.settings.set(PROVIDER_FEES_KEY, fees, actor.id, tx);
      await this.audit.log({ actorId: actor.id, action: 'settings.payouts_updated', targetType: 'settings', targetId: PAYOUT_SETTINGS_KEY, reason, ip, metadata: { before, after } }, tx);
    });
    return this.policy();
  }

  /* ---------- Soldes ---------- */

  private balanceCode(b: Beneficiary) {
    return b.type === 'shop' ? ORDER_ACCOUNTS.shop(b.shopId) : b.type === 'driver' ? ORDER_ACCOUNTS.driver(b.userId) : ACCOUNTS.userWallet(b.userId);
  }

  private ownerFilter(b: Beneficiary) {
    return b.type === 'shop' ? eq(payouts.shopId, b.shopId) : b.type === 'driver' ? eq(payouts.driverId, b.userId) : eq(payouts.clientId, b.userId);
  }

  /**
   * Argent remboursé qu'un client peut retirer : les remboursements (colis absent, réclamation) moins ses retraits.
   * L'argent rechargé sur le portefeuille, lui, sert aux achats.
   */
  private async refundedNotWithdrawn(userId: string, exec: Exec) {
    const rows = await exec.execute<{ refunded: string; withdrawn: string }>(sql`
      select
        (select coalesce(-sum(p.amount), 0) from ledger_postings p
           join ledger_accounts a on a.id = p.account_id
           join ledger_entries e on e.id = p.entry_id
          where a.code = ${ACCOUNTS.userWallet(userId)} and e.kind in (${sql.join(
            WITHDRAWABLE_REFUND_KINDS.map((k) => sql`${k}`),
            sql`, `,
          )}))::text as refunded,
        (select coalesce(sum(amount), 0) from payouts where client_id = ${userId} and status in ('requested', 'sending', 'sent', 'paid_manually'))::text as withdrawn`);
    return Math.max(0, Number(rows.rows[0].refunded) - Number(rows.rows[0].withdrawn));
  }

  /**
   * Solde d'un bénéficiaire. Pour une boutique, l'argent des commandes terminées depuis moins que le délai de réclamation,
   * ou visées par une réclamation ouverte, reste retenu : il sert à rembourser le client si besoin.
   */
  async funds(b: Beneficiary, exec: Exec = this.db) {
    const balance = -(await this.ledger.rawBalance(this.balanceCode(b), exec));
    let held = 0;
    if (b.type === 'shop') {
      const { claimWindowHours } = await this.delivery.delays();
      const rows = await exec.execute<{ held: string }>(sql`
        select coalesce(sum(o.items_total - floor(o.items_total * o.shop_commission_bps / 10000)), 0)::text as held
        from orders o left join claims c on c.order_id = o.id
        where o.shop_id = ${b.shopId} and o.status in ('delivered', 'collected')
          and (o.completed_at > now() - make_interval(hours => ${claimWindowHours}) or c.status in ('open', 'answered'))`);
      held = Number(rows.rows[0]?.held ?? 0);
    }
    const [open] = await exec
      .select({ amount: payouts.amount, number: payouts.number, status: payouts.status })
      .from(payouts)
      .where(and(this.ownerFilter(b), inArray(payouts.status, ['requested', 'sending'])));
    const policy = await this.policy();
    // Client : seul l'argent remboursé se retire ; le reste du portefeuille est « retenu » pour les achats.
    const available = b.type === 'client' ? Math.min(Math.max(0, balance), await this.refundedNotWithdrawn(b.userId, exec)) : Math.max(0, balance - held);
    if (b.type === 'client') held = Math.max(0, balance - available);
    return {
      balance,
      held: b.type === 'client' ? held : Math.min(held, Math.max(0, balance)),
      available,
      currency: 'XOF',
      minPayout: b.type === 'client' ? policy.clientMinAmount : policy.minAmount,
      openPayout: open ? { number: open.number, amount: open.amount, status: open.status } : null,
    };
  }

  /* ---------- Demande ---------- */

  async request(b: Beneficiary, actor: AuthUser, dto: PayoutRequestDto, ip: string | null) {
    const phone = normalizeBeninPhone(dto.phone);
    if (!phone) throw Errors.badRequest('PHONE_INVALID', 'Numéro Mobile Money invalide : 10 chiffres commençant par 01.');
    const policy = await this.policy();
    const min = b.type === 'client' ? policy.clientMinAmount : policy.minAmount;
    if (dto.amount < min) throw Errors.badRequest('PAYOUT_TOO_SMALL', `${b.type === 'client' ? 'Le retrait' : 'Le versement'} minimum est de ${min} FCFA.`);
    const [requester] = await this.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.id));
    const recipientName = (dto.recipientName ?? requester?.fullName ?? '').trim();
    if (recipientName.length < 2) throw Errors.badRequest('RECIPIENT_NAME_REQUIRED', 'Indiquez le nom du titulaire du compte Mobile Money.');

    const row = await this.db.transaction(async (tx) => {
      // Une demande à la fois par bénéficiaire : la ligne de la boutique (ou du livreur) sert de verrou.
      if (b.type === 'shop') await tx.select({ id: shops.id }).from(shops).where(eq(shops.id, b.shopId)).for('update');
      else if (b.type === 'driver') await tx.select({ id: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.userId, b.userId)).for('update');
      else await tx.select({ id: users.id }).from(users).where(eq(users.id, b.userId)).for('update');
      const f = await this.funds(b, tx);
      if (b.type === 'client') {
        const [{ day }] = (
          await tx.execute<{ day: string }>(
            sql`select coalesce(sum(amount), 0)::text as day from payouts where client_id = ${b.userId} and status in ('requested', 'sending', 'sent', 'paid_manually') and created_at > now() - interval '24 hours'`,
          )
        ).rows;
        if (Number(day) + dto.amount > policy.clientDailyMax) {
          throw Errors.conflict('WITHDRAWAL_DAILY_LIMIT', `Retraits limités à ${policy.clientDailyMax} FCFA par 24 heures. Reste possible : ${Math.max(0, policy.clientDailyMax - Number(day))} FCFA.`);
        }
      }
      if (f.openPayout) throw Errors.conflict('PAYOUT_ALREADY_OPEN', `Le versement ${f.openPayout.number} est déjà en cours de traitement.`);
      if (dto.amount > f.available) {
        const why = b.type === 'client' ? ' (seul l’argent remboursé se retire ; l’argent rechargé sert aux achats)' : f.held ? ` (${f.held} FCFA restent retenus pendant le délai de réclamation)` : '';
        throw Errors.conflict('INSUFFICIENT_FUNDS', `Montant disponible : ${f.available} FCFA${why}.`, {
          available: f.available,
          held: f.held,
        });
      }
      const [{ n }] = (await tx.execute<{ n: string }>(sql`select nextval('payout_number_seq')::text as n`)).rows;
      const [p] = await tx
        .insert(payouts)
        .values({
          number: `V${n}`,
          beneficiaryType: b.type,
          shopId: b.type === 'shop' ? b.shopId : null,
          driverId: b.type === 'driver' ? b.userId : null,
          clientId: b.type === 'client' ? b.userId : null,
          requestedBy: actor.id,
          amount: dto.amount,
          method: dto.method,
          phone,
          recipientName,
        })
        .returning();
      await this.ledger.post(tx, {
        kind: 'payout.reserve',
        reference: p.id,
        memo: `${b.type === 'client' ? 'Retrait' : 'Versement'} ${p.number} demandé`,
        createdBy: actor.id,
        lines: [this.balanceLine(p, dto.amount), { code: PAYOUT_ACCOUNTS.pending(p.id), kind: 'liability', amount: -dto.amount }],
      });
      await this.audit.log({ actorId: actor.id, action: 'payout.requested', targetType: 'payout', targetId: p.id, ip, metadata: { number: p.number, amount: p.amount, beneficiary: b } }, tx);
      await this.notifications.notifyRoles(
        adminRolesFor('payouts.manage'),
        {
          kind: 'payout.requested',
          title: b.type === 'client' ? `Retrait client ${p.number}` : `Versement ${p.number} à valider`,
          body: `${p.amount} FCFA vers ${formatBeninPhone(phone)} (${dto.method.toUpperCase()}).`,
          link: { payoutId: p.id, url: '#/a/argent' },
        },
        tx,
      );
      return p;
    });
    // Retrait d'un client vers son propre numéro : envoyé tout de suite par FedaPay si c'est permis (MTN, Moov).
    if (b.type === 'client' && policy.autoSendClient && row.method !== 'celtiis') {
      try {
        return await this.approve(row.id, null, ip);
      } catch (err) {
        this.logger.warn(`Retrait ${row.number} : envoi automatique impossible (${(err as Error).message}) ; il attend l’équipe.`);
      }
    }
    return this.view(row);
  }

  /** Retrait de l'argent remboursé d'un client, toujours vers le numéro de son compte. */
  async clientWithdraw(user: AuthUser, amount: number, method: (typeof PAYOUT_METHODS)[number], ip: string | null) {
    const [u] = await this.db.select({ phone: users.phone, fullName: users.fullName }).from(users).where(eq(users.id, user.id));
    if (!u.phone) throw Errors.badRequest('PHONE_REQUIRED', 'Ajoutez d’abord votre numéro Mobile Money dans votre compte.');
    const name = (u.fullName ?? '').trim();
    return this.request({ type: 'client', userId: user.id }, user, { amount, method, phone: u.phone, recipientName: name.length >= 2 ? name : 'Client KÓNÉCT' }, ip);
  }

  /** Ligne qui rend (montant négatif) ou retire (positif) l'argent au solde du bénéficiaire. */
  private balanceLine(p: PayoutRow, amount: number): PostingLine {
    if (p.beneficiaryType === 'shop') return { code: ORDER_ACCOUNTS.shop(p.shopId!), kind: 'liability', amount };
    if (p.beneficiaryType === 'client') return { code: ACCOUNTS.userWallet(p.clientId!), kind: 'liability', ownerUserId: p.clientId, amount };
    return { code: ORDER_ACCOUNTS.driver(p.driverId!), kind: 'liability', ownerUserId: p.driverId, amount };
  }

  async listFor(b: Beneficiary, limitRaw?: number) {
    const rows = await this.db
      .select()
      .from(payouts)
      .where(this.ownerFilter(b))
      .orderBy(desc(payouts.createdAt))
      .limit(pageLimit(limitRaw));
    return rows.map((r) => this.view(r));
  }

  /** Le bénéficiaire retire sa demande tant que l'équipe ne l'a pas traitée. */
  async cancel(b: Beneficiary, payoutId: string, actor: AuthUser, ip: string | null) {
    const p = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(payouts).where(eq(payouts.id, payoutId)).for('update');
      const mine = row && (b.type === 'shop' ? row.shopId === b.shopId : b.type === 'driver' ? row.driverId === b.userId : row.clientId === b.userId);
      if (!mine) throw Errors.notFound('Versement');
      if (row.status !== 'requested') throw Errors.conflict('PAYOUT_STATE_CHANGED', 'Ce versement est déjà en cours de traitement.');
      await this.release(tx, row, 'payout.cancelled', 'annulé par le demandeur', actor.id);
      const [u] = await tx.update(payouts).set({ status: 'cancelled', reason: 'Annulé par le demandeur', updatedAt: new Date() }).where(eq(payouts.id, payoutId)).returning();
      await this.audit.log({ actorId: actor.id, action: 'payout.cancelled', targetType: 'payout', targetId: payoutId, ip }, tx);
      return u;
    });
    return this.view(p);
  }

  /** Rend l'argent mis de côté au solde du bénéficiaire. */
  private async release(tx: Exec, p: PayoutRow, kind: string, why: string, actorId: string | null) {
    await this.ledger.post(tx, {
      kind,
      reference: p.id,
      memo: `Versement ${p.number} ${why}`,
      createdBy: actorId,
      lines: [{ code: PAYOUT_ACCOUNTS.pending(p.id), kind: 'liability', amount: p.amount }, this.balanceLine(p, -p.amount)],
    });
  }

  /* ---------- Équipe KÓNÉCT ---------- */

  async adminList(q: PayoutListQuery) {
    const rows = await this.db
      .select({ p: payouts, shopName: shops.name, driverName: users.fullName })
      .from(payouts)
      .leftJoin(shops, eq(shops.id, payouts.shopId))
      .leftJoin(users, eq(users.id, sql`coalesce(${payouts.driverId}, ${payouts.clientId})`))
      .where(q.status ? eq(payouts.status, q.status) : undefined)
      .orderBy(sql`case when ${payouts.status} in ('requested', 'sending') then 0 else 1 end`, desc(payouts.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ p, shopName, driverName }) => ({
      ...this.view(p),
      beneficiaryName: p.beneficiaryType === 'shop' ? shopName : (driverName ?? 'Client'),
      providerPayoutId: p.providerPayoutId,
      providerStatus: p.providerStatus,
      providerEnvironment: p.providerEnvironment,
    }));
  }

  /**
   * Valide et envoie par FedaPay. Le versement est d'abord recherché par notre référence chez FedaPay :
   * après une coupure, on reprend celui qui existe au lieu d'en créer un second.
   */
  async approve(payoutId: string, actor: AuthUser | null, ip: string | null) {
    const { client, environment } = await this.wallet.payoutClient();
    const p = await this.db.transaction(async (tx) => {
      const locked = await tx.execute(sql`select id from payouts where id = ${payoutId} for update nowait`).catch(() => {
        throw Errors.conflict('PAYOUT_BUSY', 'Ce versement est déjà en cours de validation.');
      });
      if (!locked.rows.length) throw Errors.notFound('Versement');
      const [row] = await tx.select().from(payouts).where(eq(payouts.id, payoutId));
      if (row.status !== 'requested') throw Errors.conflict('PAYOUT_STATE_CHANGED', 'Ce versement a déjà été traité.');
      let providerId = row.providerPayoutId;
      try {
        if (!providerId) {
          const existing = await client.findPayoutByMerchantReference(row.number);
          const [first, ...rest] = row.recipientName.split(/\s+/);
          const created =
            existing ??
            (await client.createPayout({
              amount: row.amount,
              description: `KÓNÉCT ${row.number}`,
              merchantReference: row.number,
              customer: { firstname: rest.length ? first : row.recipientName, lastname: rest.length ? rest.join(' ') : row.recipientName, email: this.technicalEmail(row), phone: row.phone },
            }));
          providerId = String(created.id);
        }
        await client.startPayout(providerId);
      } catch (err) {
        if (!(err instanceof FedaPayError)) throw err;
        const notEnabled = err.status === 401 || err.status === 403;
        throw new AppError(
          502,
          'PAYOUT_PROVIDER_ERROR',
          notEnabled
            ? 'FedaPay refuse le versement : les versements doivent être activés sur votre compte par le support FedaPay.'
            : `FedaPay n’a pas accepté le versement (${err.message}). Vous pouvez réessayer ou le payer vous-même.`,
        );
      }
      const now = new Date();
      const [u] = await tx
        .update(payouts)
        .set({
          status: 'sending',
          provider: 'fedapay',
          providerEnvironment: environment,
          providerPayoutId: providerId,
          providerStatus: 'started',
          decidedBy: actor?.id ?? null,
          decidedAt: now,
          lastSyncedAt: now,
          updatedAt: now,
        })
        .where(eq(payouts.id, payoutId))
        .returning();
      await this.audit.log({ actorId: actor?.id ?? null, action: actor ? 'payout.approved' : 'payout.auto_sent', targetType: 'payout', targetId: payoutId, ip, metadata: { providerPayoutId: providerId, environment } }, tx);
      await this.notifyBeneficiary(tx, u, 'payout.sending', `Versement ${u.number} en route`, `${u.amount} FCFA sont envoyés sur votre Mobile Money ${formatBeninPhone(u.phone)}.`);
      return u;
    });
    return this.view(p);
  }

  /**
   * Adresse e-mail demandée par FedaPay pour créer le destinataire. Les comptes KÓNÉCT n'ont pas d'e-mail :
   * une adresse technique est formée sur le domaine de la plateforme (PUBLIC_API_URL).
   */
  private technicalEmail(p: PayoutRow) {
    let host = 'localhost';
    try {
      host = new URL(this.env.PUBLIC_API_URL ?? 'http://localhost').hostname;
    } catch {
      /* adresse publique mal formée : valeur par défaut */
    }
    const domain = host.includes('.') ? host.replace(/^www\./, '') : 'example.com';
    return `versement-${(p.shopId ?? p.driverId ?? p.clientId)!.slice(0, 8)}@${domain}`;
  }

  async reject(payoutId: string, actor: AuthUser, reasonRaw: string, ip: string | null) {
    const reason = requireReason(reasonRaw);
    const p = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(payouts).where(eq(payouts.id, payoutId)).for('update');
      if (!row) throw Errors.notFound('Versement');
      if (row.status !== 'requested') throw Errors.conflict('PAYOUT_STATE_CHANGED', 'Ce versement a déjà été traité.');
      await this.release(tx, row, 'payout.rejected', 'refusé', actor.id);
      const [u] = await tx.update(payouts).set({ status: 'rejected', reason, decidedBy: actor.id, decidedAt: new Date(), updatedAt: new Date() }).where(eq(payouts.id, payoutId)).returning();
      await this.audit.log({ actorId: actor.id, action: 'payout.rejected', targetType: 'payout', targetId: payoutId, reason, ip }, tx);
      await this.notifyBeneficiary(tx, u, 'payout.rejected', `Versement ${u.number} refusé`, `${reason}. Les ${u.amount} FCFA sont revenus sur votre solde.`);
      return u;
    });
    return this.view(p);
  }

  /** L'équipe a payé elle-même (Celtiis, versements FedaPay pas encore activés…) : la référence du paiement est gardée. */
  async markPaidManually(payoutId: string, actor: AuthUser, reference: string, ip: string | null) {
    const p = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(payouts).where(eq(payouts.id, payoutId)).for('update');
      if (!row) throw Errors.notFound('Versement');
      if (row.status !== 'requested') throw Errors.conflict('PAYOUT_STATE_CHANGED', 'Seul un versement en attente peut être marqué comme payé.');
      await this.ledger.post(tx, {
        kind: 'payout.paid_manually',
        reference: row.id,
        memo: `Versement ${row.number} payé par l’équipe (${reference.trim()})`,
        createdBy: actor.id,
        lines: [
          { code: PAYOUT_ACCOUNTS.pending(row.id), kind: 'liability', amount: row.amount },
          { code: PAYOUT_ACCOUNTS.manual, kind: 'asset', amount: -row.amount },
        ],
      });
      const now = new Date();
      const [u] = await tx
        .update(payouts)
        .set({ status: 'paid_manually', manualReference: reference.trim(), decidedBy: actor.id, decidedAt: now, completedAt: now, updatedAt: now })
        .where(eq(payouts.id, payoutId))
        .returning();
      await this.audit.log({ actorId: actor.id, action: 'payout.paid_manually', targetType: 'payout', targetId: payoutId, ip, metadata: { reference: reference.trim() } }, tx);
      await this.notifyBeneficiary(tx, u, 'payout.sent', `Versement ${u.number} effectué`, `${u.amount} FCFA ont été versés sur ${formatBeninPhone(u.phone)}. Référence : ${reference.trim()}.`);
      return u;
    });
    return this.view(p);
  }

  /* ---------- Suivi chez FedaPay ---------- */

  /** Relit un versement en cours et l'enregistre s'il est arrivé ou s'il a échoué. */
  async sync(payoutId: string): Promise<PayoutRow> {
    const [current] = await this.db.select().from(payouts).where(eq(payouts.id, payoutId));
    if (!current) throw Errors.notFound('Versement');
    if (current.status !== 'sending' || !current.providerPayoutId) return current;
    const { client } = await this.wallet.payoutClient();
    const remote = await client.getPayout(current.providerPayoutId);
    const outcome = payoutOutcome(String(remote.status));
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(payouts).where(eq(payouts.id, payoutId)).for('update');
      const now = new Date();
      if (row.status !== 'sending') return row;
      if (outcome === 'sending') {
        const [u] = await tx
          .update(payouts)
          .set({ providerStatus: String(remote.status), lastSyncedAt: now, updatedAt: now })
          .where(eq(payouts.id, payoutId))
          .returning();
        return u;
      }
      if (outcome === 'sent') {
        const fee = feeOf(row.amount, (await providerFees(this.settings, tx)).payoutBps);
        await this.ledger.post(tx, {
          kind: 'payout.sent',
          reference: row.id,
          memo: `Versement ${row.number} envoyé par FedaPay`,
          lines: [
            { code: PAYOUT_ACCOUNTS.pending(row.id), kind: 'liability', amount: row.amount },
            ...(fee > 0 ? [{ code: PROVIDER_FEES_ACCOUNT, kind: 'expense' as const, amount: fee }] : []),
            { code: ACCOUNTS.fedapayFunds, kind: 'asset', amount: -(row.amount + fee) },
          ],
        });
        const [u] = await tx
          .update(payouts)
          .set({ status: 'sent', providerStatus: String(remote.status), lastSyncedAt: now, completedAt: now, updatedAt: now })
          .where(eq(payouts.id, payoutId))
          .returning();
        await this.audit.log({ actorId: null, action: 'payout.sent', targetType: 'payout', targetId: row.id, metadata: { providerPayoutId: row.providerPayoutId } }, tx);
        await this.notifyBeneficiary(tx, u, 'payout.sent', `Versement ${u.number} reçu`, `${u.amount} FCFA ont été envoyés sur votre Mobile Money ${formatBeninPhone(u.phone)}.`);
        return u;
      }
      await this.release(tx, row, 'payout.failed', 'en échec', null);
      const [u] = await tx
        .update(payouts)
        .set({ status: 'failed', providerStatus: String(remote.status), reason: 'L’opérateur Mobile Money n’a pas accepté l’envoi.', lastSyncedAt: now, updatedAt: now })
        .where(eq(payouts.id, payoutId))
        .returning();
      await this.audit.log({ actorId: null, action: 'payout.failed', targetType: 'payout', targetId: row.id, metadata: { providerPayoutId: row.providerPayoutId } }, tx);
      await this.notifyBeneficiary(
        tx,
        u,
        'payout.failed',
        `Versement ${u.number} en échec`,
        `L’envoi vers ${formatBeninPhone(u.phone)} a échoué. Les ${u.amount} FCFA sont revenus sur votre solde : vérifiez le numéro et redemandez.`,
      );
      await this.notifications.notifyRoles(
        adminRolesFor('payouts.manage'),
        {
          kind: 'payout.failed',
          title: `Versement ${u.number} en échec`,
          body: 'FedaPay signale un échec ; l’argent est revenu au solde du bénéficiaire.',
          link: { payoutId: u.id, url: '#/a/argent' },
        },
        tx,
      );
      return u;
    });
  }

  async adminSync(payoutId: string) {
    try {
      return this.view(await this.sync(payoutId));
    } catch (err) {
      if (err instanceof FedaPayError) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'FedaPay n’a pas répondu. Réessayez plus tard.');
      throw err;
    }
  }

  /** Appelé par la notification FedaPay « payout.* ». */
  async syncByProvider(providerPayoutId: string): Promise<string> {
    const [row] = await this.db
      .select({ id: payouts.id })
      .from(payouts)
      .where(and(eq(payouts.provider, 'fedapay'), eq(payouts.providerPayoutId, providerPayoutId)));
    if (!row) return 'unknown_payout';
    const p = await this.sync(row.id);
    return `payout_${p.status}`;
  }

  /** Relecture régulière des versements en cours, au cas où une notification se perd. */
  async syncOpen() {
    const rows = await this.db
      .select({ id: payouts.id })
      .from(payouts)
      .where(and(eq(payouts.status, 'sending'), or(isNull(payouts.lastSyncedAt), lt(payouts.lastSyncedAt, new Date(Date.now() - 60_000)))))
      .limit(50);
    for (const r of rows) await this.sync(r.id).catch((e) => this.logger.warn(`Versement ${r.id} : ${(e as Error).message}`));
    return rows.length;
  }

  /* ---------- Vues ---------- */

  private async notifyBeneficiary(tx: Exec, p: PayoutRow, kind: string, title: string, body: string) {
    const link = { payoutId: p.id, url: p.beneficiaryType === 'shop' ? '#/b/versements' : p.beneficiaryType === 'client' ? '#/portefeuille' : '#/l/gains' };
    if (p.beneficiaryType === 'driver') return this.notifications.notify({ userId: p.driverId!, kind, title, body, link }, tx);
    if (p.beneficiaryType === 'client') {
      return this.notifications.notify({ userId: p.clientId!, kind, title: title.replace(/^Versement/, 'Retrait'), body: body.replace(/sur votre solde/, 'sur votre portefeuille'), link }, tx);
    }
    await this.notifications.notify({ userId: p.requestedBy, kind, title, body, link }, tx);
  }

  view(p: PayoutRow) {
    return {
      id: p.id,
      number: p.number,
      beneficiaryType: p.beneficiaryType,
      shopId: p.shopId,
      driverId: p.driverId,
      clientId: p.clientId,
      amount: p.amount,
      method: p.method,
      phone: formatBeninPhone(p.phone),
      recipientName: p.recipientName,
      status: p.status as PayoutStatus,
      statusLabel: STATUS_LABEL[p.status as PayoutStatus],
      reason: p.reason,
      manualReference: p.manualReference,
      createdAt: p.createdAt,
      decidedAt: p.decidedAt,
      completedAt: p.completedAt,
    };
  }
}
