import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, count, desc, eq, isNotNull, lt, or, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db } from '../../db/db.module';
import { ledgerAccounts, ledgerEntries, ledgerPostings, paymentWebhookEvents, users, walletDeposits } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { AppError, Errors, requireReason } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { isSealed, maskSecret, Sealed, SettingsService } from '../../common/settings.service';
import { feeOf, PROVIDER_FEES_ACCOUNT, providerFees } from './fees';
import { decodeCursor, encodeCursor, pageLimit } from '../../common/util';
import { depositOutcome, FedaPayClient, FedaPayEnvironment, FedaPayError, transactionIdFromEvent, verifyFedaPaySignature } from './fedapay';
import { ACCOUNTS, LedgerService } from './ledger.service';
import { DepositListQuery, FedaPaySettingsDto, WalletSettingsDto } from './wallet.dto';

export const FEDAPAY_KEY = 'payments.fedapay';
export const WALLET_KEY = 'wallet.limits';
const SECRET_FIELD = 'payments.fedapay.secretKey';
const WEBHOOK_FIELD = 'payments.fedapay.webhookSecret';

interface FedaPaySettings {
  environment: FedaPayEnvironment;
  secretKey: Sealed | null;
  webhookSecret: Sealed | null;
  callbackUrl: string | null;
}

export interface WalletLimits {
  depositsEnabled: boolean;
  minDeposit: number;
  maxDeposit: number;
  maxBalance: number;
}

/** Limites de départ, à valider : elles protègent tant que le cadre réglementaire du solde n'est pas confirmé. */
export const DEFAULT_WALLET_LIMITS: WalletLimits = { depositsEnabled: true, minDeposit: 200, maxDeposit: 200_000, maxBalance: 500_000 };

type DepositRow = typeof walletDeposits.$inferSelect;

@Injectable()
export class WalletService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Wallet');
  private syncTimer: NodeJS.Timeout | null = null;
  /** Branché par le module des versements : relit un versement signalé par FedaPay. */
  onPayoutEvent: ((providerPayoutId: string) => Promise<string>) | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (this.env.DEPOSIT_SYNC_INTERVAL_MS > 0) {
      this.syncTimer = setInterval(() => void this.syncPending().catch((e) => this.logger.warn(`Relecture des dépôts : ${(e as Error).message}`)), this.env.DEPOSIT_SYNC_INTERVAL_MS);
      this.syncTimer.unref();
    }
  }

  onModuleDestroy() {
    if (this.syncTimer) clearInterval(this.syncTimer);
  }

  /**
   * Filet de sécurité si une notification FedaPay se perd : les dépôts en attente depuis plus d'une minute
   * (et moins de 48 heures) sont relus chez FedaPay, au plus une fois toutes les deux minutes chacun.
   */
  async syncPending(limit = 20): Promise<number> {
    if (!(await this.fedapay())) return 0;
    const rows = await this.db
      .select({ id: walletDeposits.id })
      .from(walletDeposits)
      .where(
        and(
          eq(walletDeposits.status, 'pending'),
          isNotNull(walletDeposits.providerTransactionId),
          sql`${walletDeposits.createdAt} < now() - interval '1 minute'`,
          sql`${walletDeposits.createdAt} > now() - interval '48 hours'`,
          sql`(${walletDeposits.lastSyncedAt} is null or ${walletDeposits.lastSyncedAt} < now() - interval '2 minutes')`,
        ),
      )
      .orderBy(walletDeposits.createdAt)
      .limit(limit);
    let done = 0;
    for (const r of rows) {
      try {
        await this.sync(r.id);
        done++;
      } catch (e) {
        this.logger.warn(`Dépôt ${r.id} : ${(e as Error).message}`);
      }
    }
    return done;
  }

  /* ---------- Réglages ---------- */

  private async fedapay() {
    const s = await this.settings.get<FedaPaySettings>(FEDAPAY_KEY);
    if (!s) return null;
    return {
      environment: s.environment,
      secretKey: isSealed(s.secretKey) ? this.settings.open(s.secretKey, SECRET_FIELD) : null,
      webhookSecret: isSealed(s.webhookSecret) ? this.settings.open(s.webhookSecret, WEBHOOK_FIELD) : null,
      callbackUrl: s.callbackUrl,
    };
  }

  /** Refuse tout dépôt sans clé, et tout environnement d'essai en production : de l'argent fictif ne doit jamais créditer un vrai portefeuille. */
  private async usableClient() {
    const cfg = await this.fedapay();
    if (!cfg?.secretKey) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Les dépôts ne sont pas encore ouverts.');
    if (this.env.NODE_ENV === 'production' && cfg.environment !== 'live') {
      throw new AppError(503, 'PAYMENTS_MISCONFIGURED', 'Les dépôts sont momentanément indisponibles.');
    }
    return { cfg, client: new FedaPayClient(cfg.secretKey, cfg.environment, this.env.FEDAPAY_API_BASE) };
  }

  /** Client FedaPay pour les versements, avec les mêmes garde-fous que les dépôts. */
  async payoutClient() {
    const cfg = await this.fedapay();
    if (!cfg?.secretKey) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'FedaPay n’est pas configuré : saisissez les clés dans Réglages avant d’envoyer un versement.');
    if (this.env.NODE_ENV === 'production' && cfg.environment !== 'live') {
      throw new AppError(503, 'PAYMENTS_MISCONFIGURED', 'En production, les versements exigent l’environnement live de FedaPay.');
    }
    return { environment: cfg.environment, client: new FedaPayClient(cfg.secretKey, cfg.environment, this.env.FEDAPAY_API_BASE) };
  }

  async limits(): Promise<WalletLimits> {
    return { ...DEFAULT_WALLET_LIMITS, ...((await this.settings.get<Partial<WalletLimits>>(WALLET_KEY)) ?? {}) };
  }

  /* ---------- Côté client ---------- */

  async summary(userId: string) {
    const [limits, cfg, balance] = await Promise.all([this.limits(), this.fedapay(), this.ledger.walletBalance(userId)]);
    const [{ n: pending }] = await this.db
      .select({ n: count() })
      .from(walletDeposits)
      .where(and(eq(walletDeposits.userId, userId), eq(walletDeposits.status, 'pending')));
    const configured = Boolean(cfg?.secretKey) && (this.env.NODE_ENV !== 'production' || cfg?.environment === 'live');
    return {
      balance,
      currency: 'XOF',
      pendingDeposits: pending,
      deposits: { available: configured && limits.depositsEnabled, min: limits.minDeposit, max: Math.min(limits.maxDeposit, Math.max(0, limits.maxBalance - balance)) },
      maxBalance: limits.maxBalance,
    };
  }

  async history(userId: string, cursorRaw?: string, limitRaw?: number) {
    const limit = pageLimit(limitRaw);
    const cursor = decodeCursor(cursorRaw);
    const rows = await this.db
      .select({ id: ledgerPostings.id, amount: ledgerPostings.amount, createdAt: ledgerPostings.createdAt, kind: ledgerEntries.kind, memo: ledgerEntries.memo, reference: ledgerEntries.reference })
      .from(ledgerPostings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerPostings.accountId))
      .innerJoin(ledgerEntries, eq(ledgerEntries.id, ledgerPostings.entryId))
      .where(
        and(
          eq(ledgerAccounts.code, ACCOUNTS.userWallet(userId)),
          cursor ? or(lt(ledgerPostings.createdAt, new Date(cursor.t)), and(eq(ledgerPostings.createdAt, new Date(cursor.t)), lt(ledgerPostings.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(desc(ledgerPostings.createdAt), desc(ledgerPostings.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      // Vu du client : un crédit de son portefeuille est une entrée d'argent, donc un montant positif.
      items: page.map((r) => ({ id: r.id, amount: -r.amount, kind: r.kind, label: r.memo, reference: r.reference, createdAt: r.createdAt })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async createDeposit(user: AuthUser, amount: number, ip: string | null) {
    const limits = await this.limits();
    const { cfg, client } = await this.usableClient();
    if (!limits.depositsEnabled) throw new AppError(503, 'DEPOSITS_PAUSED', 'Les dépôts sont momentanément suspendus.');
    if (amount < limits.minDeposit || amount > limits.maxDeposit) {
      throw Errors.badRequest('DEPOSIT_AMOUNT_OUT_OF_RANGE', `Montant entre ${limits.minDeposit} et ${limits.maxDeposit} FCFA.`, { min: limits.minDeposit, max: limits.maxDeposit });
    }
    const balance = await this.ledger.walletBalance(user.id);
    if (balance + amount > limits.maxBalance) {
      throw Errors.badRequest('WALLET_BALANCE_LIMIT', `Le solde d’un portefeuille est limité à ${limits.maxBalance} FCFA.`, { max: limits.maxBalance, balance });
    }

    const [deposit] = await this.db.insert(walletDeposits).values({ userId: user.id, amount, providerEnvironment: cfg.environment }).returning();
    try {
      const tx = await client.createTransaction({
        amount,
        description: `Dépôt KÓNÉCT ${deposit.id.slice(0, 8)}`,
        callbackUrl: cfg.callbackUrl,
        metadata: { deposit_id: deposit.id },
      });
      const link = await client.createPaymentLink(tx.id);
      const [updated] = await this.db
        .update(walletDeposits)
        .set({ providerTransactionId: String(tx.id), providerReference: tx.reference ?? null, providerStatus: tx.status, paymentUrl: link.url, updatedAt: new Date() })
        .where(eq(walletDeposits.id, deposit.id))
        .returning();
      await this.audit.log({ actorId: user.id, action: 'wallet.deposit_started', targetType: 'deposit', targetId: deposit.id, ip, metadata: { amount, providerTransactionId: String(tx.id) } });
      return this.view(updated);
    } catch (err) {
      const reason = err instanceof FedaPayError ? `PROVIDER_ERROR_${err.status}` : 'PROVIDER_ERROR';
      await this.db.update(walletDeposits).set({ status: 'failed', failureReason: reason, updatedAt: new Date() }).where(eq(walletDeposits.id, deposit.id));
      this.logger.error(`Création du dépôt ${deposit.id} refusée par FedaPay : ${(err as Error).message}`);
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Le service de paiement n’a pas répondu. Aucun montant n’a été prélevé ; réessayez.');
    }
  }

  async getDeposit(userId: string, depositId: string) {
    const [deposit] = await this.db.select().from(walletDeposits).where(and(eq(walletDeposits.id, depositId), eq(walletDeposits.userId, userId)));
    if (!deposit) throw Errors.notFound('Dépôt');
    // Au retour de la page de paiement, la notification peut ne pas être encore arrivée : on interroge FedaPay.
    const stale = !deposit.lastSyncedAt || Date.now() - deposit.lastSyncedAt.getTime() > 5_000;
    if (deposit.status === 'pending' && deposit.providerTransactionId && stale) {
      try {
        return this.view(await this.sync(deposit.id));
      } catch (err) {
        this.logger.warn(`Synchronisation du dépôt ${deposit.id} impossible : ${(err as Error).message}`);
      }
    }
    return this.view(deposit);
  }

  private view(d: DepositRow) {
    return {
      id: d.id,
      amount: d.amount,
      currency: 'XOF',
      status: d.status,
      paymentUrl: d.status === 'pending' ? d.paymentUrl : null,
      failureReason: d.failureReason,
      createdAt: d.createdAt,
      completedAt: d.completedAt,
    };
  }

  /* ---------- Rapprochement avec FedaPay ---------- */

  /**
   * Relit la transaction chez FedaPay et applique son état. C'est la seule voie qui crédite un portefeuille :
   * une notification ne fait que déclencher cette relecture, son contenu n'est jamais pris pour argent comptant.
   */
  async sync(depositId: string): Promise<DepositRow> {
    const [deposit] = await this.db.select().from(walletDeposits).where(eq(walletDeposits.id, depositId));
    if (!deposit) throw Errors.notFound('Dépôt');
    if (deposit.status !== 'pending' || !deposit.providerTransactionId) return deposit;
    const { client } = await this.usableClient();
    const tx = await client.getTransaction(deposit.providerTransactionId);
    let outcome = depositOutcome(String(tx.status ?? ''));
    let reason: string | null = outcome === 'failed' ? `PROVIDER_${String(tx.status).toUpperCase()}` : null;
    if (outcome === 'succeeded' && Number(tx.amount) !== deposit.amount) {
      outcome = 'failed';
      reason = 'AMOUNT_MISMATCH';
      await this.audit.log({
        actorId: null,
        action: 'wallet.deposit_amount_mismatch',
        targetType: 'deposit',
        targetId: deposit.id,
        reason: 'Montant FedaPay différent du dépôt demandé',
        metadata: { expected: deposit.amount, received: Number(tx.amount), providerTransactionId: deposit.providerTransactionId },
      });
    }
    return this.apply(deposit.id, outcome, String(tx.status ?? ''), reason);
  }

  private async apply(depositId: string, outcome: 'succeeded' | 'failed' | 'pending', providerStatus: string, reason: string | null): Promise<DepositRow> {
    return this.db.transaction(async (tx) => {
      // Verrou : deux notifications simultanées ne peuvent pas créditer deux fois.
      const [d] = await tx.select().from(walletDeposits).where(eq(walletDeposits.id, depositId)).for('update');
      if (d.status !== 'pending') return d;
      const now = new Date();
      if (outcome === 'pending') {
        const [row] = await tx.update(walletDeposits).set({ providerStatus, lastSyncedAt: now, updatedAt: now }).where(eq(walletDeposits.id, depositId)).returning();
        return row;
      }
      if (outcome === 'failed') {
        const [row] = await tx
          .update(walletDeposits)
          .set({ status: 'failed', providerStatus, failureReason: reason, lastSyncedAt: now, completedAt: now, updatedAt: now })
          .where(eq(walletDeposits.id, depositId))
          .returning();
        await this.notifications.notify(
          { userId: d.userId, kind: 'wallet.deposit_failed', title: 'Dépôt non abouti', body: `Votre dépôt de ${d.amount} FCFA n’a pas abouti. Aucun montant n’a été ajouté.`, link: { depositId } },
          tx,
        );
        return row;
      }
      // Le client est crédité du montant payé ; les frais de FedaPay (s'ils sont renseignés) sont une charge de KÓNÉCT.
      const fee = feeOf(d.amount, (await providerFees(this.settings, tx)).depositBps);
      const entryId = await this.ledger.post(tx, {
        kind: 'wallet.deposit',
        reference: d.id,
        memo: 'Dépôt FedaPay',
        lines: [
          { code: ACCOUNTS.fedapayFunds, kind: 'asset', amount: d.amount - fee },
          ...(fee > 0 ? [{ code: PROVIDER_FEES_ACCOUNT, kind: 'expense' as const, amount: fee }] : []),
          { code: ACCOUNTS.userWallet(d.userId), kind: 'liability', ownerUserId: d.userId, amount: -d.amount },
        ],
      });
      const [row] = await tx
        .update(walletDeposits)
        .set({ status: 'succeeded', providerStatus, ledgerEntryId: entryId, lastSyncedAt: now, completedAt: now, updatedAt: now })
        .where(eq(walletDeposits.id, depositId))
        .returning();
      await this.audit.log({ actorId: null, action: 'wallet.deposit_credited', targetType: 'deposit', targetId: d.id, metadata: { amount: d.amount, userId: d.userId, entryId } }, tx);
      await this.notifications.notify(
        { userId: d.userId, kind: 'wallet.deposit_succeeded', title: 'Dépôt reçu', body: `${d.amount} FCFA ont été ajoutés à votre portefeuille.`, link: { depositId } },
        tx,
      );
      return row;
    });
  }

  /** Notification FedaPay : signature vérifiée, trace conservée, puis relecture de la transaction. */
  async handleWebhook(rawBody: string, signature: string | undefined): Promise<{ status: number; outcome: string }> {
    const cfg = await this.fedapay();
    const valid = Boolean(cfg?.webhookSecret) && verifyFedaPaySignature(rawBody, signature, cfg!.webhookSecret!);
    let event: Record<string, unknown> = {};
    try {
      event = JSON.parse(rawBody);
    } catch {
      /* corps illisible : enregistré tel quel */
    }
    const name = typeof event.name === 'string' ? event.name : null;
    const txId = valid ? transactionIdFromEvent(event) : null;
    const record = (outcome: string) =>
      this.db.insert(paymentWebhookEvents).values({ provider: 'fedapay', eventName: name, providerObjectId: txId, signatureValid: valid, payload: rawBody.slice(0, 20_000), outcome });

    if (!valid) {
      await record('rejected_signature');
      return { status: 400, outcome: 'rejected_signature' };
    }
    if (name?.startsWith('payout.') && txId && this.onPayoutEvent) {
      try {
        const outcome = await this.onPayoutEvent(txId);
        await record(outcome);
        return { status: 200, outcome };
      } catch (err) {
        await record('provider_unreachable');
        this.logger.error(`Relecture du versement ${txId} impossible : ${(err as Error).message}`);
        return { status: 503, outcome: 'provider_unreachable' };
      }
    }
    if (!name?.startsWith('transaction.') || !txId) {
      await record('ignored');
      return { status: 200, outcome: 'ignored' };
    }
    const [deposit] = await this.db
      .select({ id: walletDeposits.id })
      .from(walletDeposits)
      .where(and(eq(walletDeposits.provider, 'fedapay'), eq(walletDeposits.providerTransactionId, txId)));
    if (!deposit) {
      await record('unknown_transaction');
      return { status: 200, outcome: 'unknown_transaction' };
    }
    try {
      const d = await this.sync(deposit.id);
      await record(`deposit_${d.status}`);
      return { status: 200, outcome: `deposit_${d.status}` };
    } catch (err) {
      // FedaPay relancera la notification : rien n'est perdu.
      await record('provider_unreachable');
      this.logger.error(`Relecture FedaPay impossible pour ${txId} : ${(err as Error).message}`);
      return { status: 503, outcome: 'provider_unreachable' };
    }
  }

  /* ---------- Console ---------- */

  async fedapaySettingsView() {
    const cfg = await this.fedapay();
    const base = this.env.PUBLIC_API_URL?.replace(/\/+$/, '');
    return {
      configured: Boolean(cfg?.secretKey),
      environment: cfg?.environment ?? null,
      secretKey: maskSecret(cfg?.secretKey),
      webhookSecret: maskSecret(cfg?.webhookSecret),
      callbackUrl: cfg?.callbackUrl ?? null,
      webhookUrl: base ? `${base}/v1/webhooks/fedapay` : '/v1/webhooks/fedapay',
      acceptsDeposits: Boolean(cfg?.secretKey) && (this.env.NODE_ENV !== 'production' || cfg?.environment === 'live'),
    };
  }

  async setFedapaySettings(dto: FedaPaySettingsDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    if (this.env.NODE_ENV === 'production' && dto.environment !== 'live') {
      throw Errors.badRequest('SANDBOX_IN_PRODUCTION', 'En production, seul l’environnement live est accepté.');
    }
    const current = await this.settings.get<FedaPaySettings>(FEDAPAY_KEY);
    const envChanged = current && current.environment !== dto.environment;
    if ((!current?.secretKey || envChanged) && !dto.secretKey) {
      throw Errors.badRequest('SECRET_KEY_REQUIRED', 'Saisissez la clé secrète de cet environnement.');
    }
    if ((!current?.webhookSecret || envChanged) && !dto.webhookSecret) {
      throw Errors.badRequest('WEBHOOK_SECRET_REQUIRED', 'Saisissez le secret des notifications de cet environnement.');
    }
    if (dto.secretKey && !dto.secretKey.startsWith(dto.environment === 'live' ? 'sk_live' : 'sk_sandbox')) {
      throw Errors.badRequest('SECRET_KEY_ENVIRONMENT', `Cette clé ne correspond pas à l’environnement ${dto.environment}.`);
    }
    const value: FedaPaySettings = {
      environment: dto.environment,
      secretKey: dto.secretKey ? this.settings.seal(dto.secretKey, SECRET_FIELD) : current!.secretKey,
      webhookSecret: dto.webhookSecret ? this.settings.seal(dto.webhookSecret, WEBHOOK_FIELD) : current!.webhookSecret,
      callbackUrl: dto.callbackUrl === undefined ? (current?.callbackUrl ?? null) : dto.callbackUrl,
    };
    await this.db.transaction(async (tx) => {
      await this.settings.set(FEDAPAY_KEY, value, actor.id, tx);
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'settings.fedapay_updated',
          targetType: 'settings',
          targetId: FEDAPAY_KEY,
          reason,
          ip,
          metadata: { environment: dto.environment, secretKeyChanged: Boolean(dto.secretKey), webhookSecretChanged: Boolean(dto.webhookSecret) },
        },
        tx,
      );
    });
    return this.fedapaySettingsView();
  }

  async testFedapay() {
    const cfg = await this.fedapay();
    if (!cfg?.secretKey) throw new AppError(503, 'PAYMENTS_NOT_CONFIGURED', 'Aucune clé FedaPay enregistrée.');
    try {
      await new FedaPayClient(cfg.secretKey, cfg.environment, this.env.FEDAPAY_API_BASE).ping();
      return { ok: true, environment: cfg.environment };
    } catch (err) {
      const status = err instanceof FedaPayError ? err.status : 0;
      return { ok: false, environment: cfg.environment, providerStatus: status, message: status === 401 ? 'Clé refusée par FedaPay.' : 'FedaPay n’a pas répondu correctement.' };
    }
  }

  async setLimits(dto: WalletSettingsDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    if (dto.minDeposit > dto.maxDeposit || dto.maxDeposit > dto.maxBalance) {
      throw Errors.badRequest('LIMITS_INCONSISTENT', 'Il faut : dépôt minimum ≤ dépôt maximum ≤ solde maximum.');
    }
    const { reason: _r, ...values } = dto;
    const before = await this.limits();
    await this.db.transaction(async (tx) => {
      await this.settings.set(WALLET_KEY, values, actor.id, tx);
      await this.audit.log({ actorId: actor.id, action: 'settings.wallet_updated', targetType: 'settings', targetId: WALLET_KEY, reason, ip, metadata: { before, after: values } }, tx);
    });
    return this.limits();
  }

  async deposits(q: DepositListQuery) {
    const rows = await this.db
      .select({ d: walletDeposits, phone: users.phone, fullName: users.fullName })
      .from(walletDeposits)
      .innerJoin(users, eq(users.id, walletDeposits.userId))
      .where(and(q.status ? eq(walletDeposits.status, q.status) : undefined, q.userId ? eq(walletDeposits.userId, q.userId) : undefined))
      .orderBy(desc(walletDeposits.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ d, phone, fullName }) => ({
      ...this.view(d),
      user: { id: d.userId, phone: formatBeninPhone(phone), fullName },
      providerEnvironment: d.providerEnvironment,
      providerTransactionId: d.providerTransactionId,
      providerReference: d.providerReference,
      providerStatus: d.providerStatus,
      lastSyncedAt: d.lastSyncedAt,
    }));
  }

  async adminSync(depositId: string, actor: AuthUser, ip: string | null) {
    try {
      const d = await this.sync(depositId);
      await this.audit.log({ actorId: actor.id, action: 'wallet.deposit_synced', targetType: 'deposit', targetId: depositId, ip, metadata: { status: d.status } });
      return this.view(d);
    } catch (err) {
      if (err instanceof FedaPayError) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'FedaPay n’a pas répondu. Réessayez plus tard.');
      throw err;
    }
  }

  ledgerCheck() {
    return this.ledger.check();
  }
}

