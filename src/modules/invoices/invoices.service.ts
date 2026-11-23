import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db, Exec } from '../../db/db.module';
import { claims, invoices, InvoiceStatus, orderItems, orders, products, shopInvoicing, shopMembers, shops, users, zones } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { adminRolesFor } from '../../common/auth/permissions';
import { AppError, Errors } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { SettingsService } from '../../common/settings.service';
import { pageLimit } from '../../common/util';
import { ShopAccessService } from '../shops/shop-access.service';
import { EmcfClient, EmcfError, EmcfInvoiceRequest } from './emcf';
import { InvoiceListQuery, InvoicingSettingsDto } from './invoices.dto';

type InvoiceRow = typeof invoices.$inferSelect;
type OrderRow = typeof orders.$inferSelect;
type SettingsRow = typeof shopInvoicing.$inferSelect;
type Item = InvoiceRow['items'][number];

/** Libellés sûrs des groupes de taxe ; les taux viennent de la DGI (GET /api/info/taxGroups) quand le jeton est enregistré. */
export const TAX_GROUP_LABELS: Record<string, string> = { A: 'A · Exonéré', B: 'B · Taxable (TVA)', C: 'Groupe C', D: 'Groupe D', E: 'Groupe E', F: 'Groupe F' };
const PAYMENT_LABELS: Record<string, string> = {
  ESPECES: 'Espèces',
  VIREMENT: 'Virement',
  CARTEBANCAIRE: 'Carte bancaire',
  MOBILEMONEY: 'Mobile Money',
  CHEQUES: 'Chèque',
  CREDIT: 'Crédit',
  AUTRE: 'Autre',
  KONECT: 'Payé en ligne sur KÓNÉCT',
};
const STATUS_LABELS: Record<InvoiceStatus, string> = { pending: 'En préparation', issuing: 'En cours de certification', issued: 'Émise', failed: 'Non émise', needs_review: 'À vérifier' };
const MAX_ATTEMPTS = 6;
const OPERATOR = 'KÓNÉCT (vente en ligne)';

/**
 * Factures des commandes remises au client.
 * - La boutique a renseigné son IFU et son jeton e-MECeF : facture normalisée certifiée par la DGI (codeMECeFDGI, QR, NIM, compteurs).
 * - Sinon : facture établie par KÓNÉCT pour le compte de la boutique, clairement marquée « non normalisée ».
 * La facture est préparée dans la même transaction que la remise (code ou QR validé), puis émise hors transaction ;
 * un remboursement de réclamation pris sur la boutique donne une facture d'avoir (FA) liée à la facture d'origine.
 */
@Injectable()
export class InvoicesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Invoices');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<number> | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
    private readonly access: ShopAccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (this.env.INVOICE_DISPATCH_INTERVAL_MS > 0) {
      this.timer = setInterval(() => void this.dispatchOnce().catch((e) => this.logger.error(`Émission des factures : ${(e as Error).message}`)), this.env.INVOICE_DISPATCH_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Émet sans attendre le prochain passage (après une remise). Sans effet quand l'émission automatique est coupée (tests). */
  kick() {
    if (this.env.INVOICE_DISPATCH_INTERVAL_MS > 0) setImmediate(() => void this.dispatchOnce().catch((e) => this.logger.error((e as Error).message)));
  }

  /* ---------- Réglages de la boutique ---------- */

  private async settingsRow(shopId: string, exec: Exec = this.db): Promise<SettingsRow | null> {
    const [row] = await exec.select().from(shopInvoicing).where(eq(shopInvoicing.shopId, shopId));
    return row ?? null;
  }

  private settingsView(row: SettingsRow | null) {
    return {
      ifu: row?.ifu ?? null,
      rccm: row?.rccm ?? null,
      emecef: {
        enabled: Boolean(row?.emcfEnabled),
        environment: row?.emcfEnvironment ?? 'test',
        hasToken: Boolean(row?.emcfToken),
        nim: row?.emcfNim ?? null,
        tokenValidUntil: row?.emcfTokenValidUntil ?? null,
        verifiedAt: row?.verifiedAt ?? null,
      },
      defaultTaxGroup: row?.defaultTaxGroup ?? 'B',
      paymentType: row?.paymentType ?? 'MOBILEMONEY',
      mode: row?.emcfEnabled ? 'emecef' : 'konect',
      taxGroups: Object.entries(TAX_GROUP_LABELS).map(([code, label]) => ({ code, label })),
      paymentTypes: Object.entries(PAYMENT_LABELS)
        .filter(([k]) => k !== 'KONECT')
        .map(([code, label]) => ({ code, label })),
    };
  }

  async getSettings(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'invoices.read');
    return this.settingsView(await this.settingsRow(shopId));
  }

  private client(row: Pick<SettingsRow, 'emcfToken' | 'emcfEnvironment' | 'shopId'>, token?: string) {
    const plain = token ?? (row.emcfToken ? this.settings.open(row.emcfToken, `shop:${row.shopId}:emcf`) : null);
    if (!plain) throw Errors.badRequest('EMCF_TOKEN_REQUIRED', 'Entrez le jeton e-MECeF fourni par la DGI.');
    return new EmcfClient(plain, row.emcfEnvironment as 'test' | 'production', this.env.EMCF_API_BASE);
  }

  /**
   * Enregistre les réglages. Pour activer la facture normalisée, le jeton est d'abord essayé auprès de la DGI :
   * l'IFU qu'il porte doit être celui de la boutique et il doit être encore valable.
   */
  async saveSettings(shopId: string, user: AuthUser, dto: InvoicingSettingsDto, ip: string | null) {
    await this.access.require(shopId, user.id, 'invoices.manage');
    const before = await this.settingsRow(shopId);
    const ifu = dto.ifu ?? before?.ifu ?? null;
    const values: Partial<SettingsRow> = {
      ifu,
      rccm: dto.rccm?.trim() || null,
      emcfEnvironment: dto.environment,
      defaultTaxGroup: dto.defaultTaxGroup,
      paymentType: dto.paymentType,
      emcfEnabled: false,
      updatedBy: user.id,
      updatedAt: new Date(),
    };
    if (dto.token) values.emcfToken = this.settings.seal(dto.token.trim(), `shop:${shopId}:emcf`);
    if (dto.emecef) {
      if (!ifu) throw Errors.badRequest('IFU_REQUIRED', 'Entrez l’IFU de la boutique (13 chiffres).');
      const probe = { shopId, emcfEnvironment: dto.environment, emcfToken: values.emcfToken ?? before?.emcfToken ?? null };
      let status;
      try {
        status = await this.client(probe).status();
      } catch (err) {
        if (err instanceof EmcfError) throw new AppError(400, 'EMCF_CHECK_FAILED', `La DGI n’a pas validé ce jeton : ${err.message}`);
        throw err;
      }
      if (status.ifu && status.ifu !== ifu) throw new AppError(400, 'EMCF_IFU_MISMATCH', `Ce jeton appartient à l’IFU ${status.ifu}, pas à ${ifu}.`);
      const validUntil = status.tokenValid ? new Date(status.tokenValid) : null;
      if (validUntil && !Number.isNaN(validUntil.getTime()) && validUntil.getTime() < Date.now()) {
        throw new AppError(400, 'EMCF_TOKEN_EXPIRED', 'Ce jeton e-MECeF a expiré : demandez-en un nouveau à la DGI.');
      }
      Object.assign(values, { emcfEnabled: true, emcfNim: status.nim ?? null, emcfTokenValidUntil: validUntil && !Number.isNaN(validUntil.getTime()) ? validUntil : null, verifiedAt: new Date() });
    }
    await this.db.transaction(async (tx) => {
      await tx
        .insert(shopInvoicing)
        .values({ shopId, ...values })
        .onConflictDoUpdate({ target: shopInvoicing.shopId, set: values });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'shop.invoicing_updated',
          targetType: 'shop',
          targetId: shopId,
          ip,
          // Le jeton n'apparaît jamais dans le journal.
          metadata: { emecef: Boolean(values.emcfEnabled), environment: dto.environment, ifu, tokenChanged: Boolean(dto.token), defaultTaxGroup: dto.defaultTaxGroup },
        },
        tx,
      );
    });
    return this.settingsView(await this.settingsRow(shopId));
  }

  /** Taux des groupes de taxe, lus à la DGI avec le jeton de la boutique. */
  async taxRates(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'invoices.read');
    const row = await this.settingsRow(shopId);
    if (!row?.emcfToken) return null;
    try {
      return await this.client(row).taxGroups();
    } catch (err) {
      if (err instanceof EmcfError) throw new AppError(502, 'EMCF_UNAVAILABLE', err.message);
      throw err;
    }
  }

  /** Arrête la facture normalisée et efface le jeton : KÓNÉCT établit de nouveau les factures. */
  async disableEmecef(shopId: string, user: AuthUser, ip: string | null) {
    await this.access.require(shopId, user.id, 'invoices.manage');
    await this.db.transaction(async (tx) => {
      await tx
        .update(shopInvoicing)
        .set({ emcfEnabled: false, emcfToken: null, emcfNim: null, emcfTokenValidUntil: null, updatedBy: user.id, updatedAt: new Date() })
        .where(eq(shopInvoicing.shopId, shopId));
      await this.audit.log({ actorId: user.id, action: 'shop.emecef_disabled', targetType: 'shop', targetId: shopId, ip }, tx);
    });
    return this.settingsView(await this.settingsRow(shopId));
  }

  /* ---------- Préparation (dans la transaction de la remise ou du remboursement) ---------- */

  private async sellerSnapshot(exec: Exec, shopId: string, s: SettingsRow | null) {
    const [row] = await exec.select({ shop: shops, zoneName: zones.name }).from(shops).innerJoin(zones, eq(zones.code, shops.zoneCode)).where(eq(shops.id, shopId));
    return { name: row.shop.name, phone: formatBeninPhone(row.shop.phone), address: [row.shop.addressDetails, row.zoneName].filter(Boolean).join(', '), ifu: s?.ifu ?? null, rccm: s?.rccm ?? null };
  }

  /** Facture de vente d'une commande remise. Une seule par commande (index unique). */
  async enqueueSale(tx: Exec, o: OrderRow) {
    const s = await this.settingsRow(o.shopId, tx);
    const kind = s?.emcfEnabled && s.emcfToken && s.ifu ? 'emecef' : 'konect';
    const lines = await tx
      .select({
        name: orderItems.name,
        variantLabel: orderItems.variantLabel,
        unitPrice: orderItems.unitPrice,
        quantity: orderItems.quantity,
        lineTotal: orderItems.lineTotal,
        taxGroup: products.taxGroup,
      })
      .from(orderItems)
      .innerJoin(products, eq(products.id, orderItems.productId))
      .where(eq(orderItems.orderId, o.id));
    const items: Item[] = lines.map((l) => ({
      name: [l.name, l.variantLabel].filter(Boolean).join(' · '),
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      total: l.lineTotal,
      taxGroup: kind === 'emecef' ? (l.taxGroup ?? s!.defaultTaxGroup) : null,
    }));
    const [client] = await tx.select({ name: users.fullName, phone: users.phone, billingName: users.billingName, billingIfu: users.billingIfu }).from(users).where(eq(users.id, o.clientId));
    await tx
      .insert(invoices)
      .values({
        kind,
        type: 'FV',
        orderId: o.id,
        shopId: o.shopId,
        clientId: o.clientId,
        items,
        total: o.itemsTotal,
        seller: await this.sellerSnapshot(tx, o.shopId, s),
        // Le client peut demander ses factures au nom de son entreprise, avec son IFU.
        buyer: { name: client?.billingName ?? client?.name ?? 'Client', phone: client ? formatBeninPhone(client.phone) : null, ...(client?.billingIfu && { ifu: client.billingIfu }) },
        paymentType: kind === 'emecef' ? s!.paymentType : 'KONECT',
        environment: kind === 'emecef' ? s!.emcfEnvironment : null,
        shareToken: randomBytes(18).toString('base64url'),
      })
      .onConflictDoNothing();
  }

  /**
   * Facture d'avoir pour un remboursement de réclamation pris sur la boutique.
   * Remboursement total : les lignes de la facture d'origine. Partiel : une ligne au groupe de taxe de la facture d'origine ;
   * si celle-ci mêle plusieurs groupes, l'avoir est à faire par la boutique (statut « à vérifier »).
   */
  async enqueueCredit(tx: Exec, claimId: string, amount: number) {
    const [c] = await tx.select().from(claims).where(eq(claims.id, claimId));
    const [original] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.orderId, c.orderId), eq(invoices.type, 'FV')));
    if (!original) return;
    const full = amount >= original.total;
    const items: Item[] = full ? original.items : proRataCredit(original.items, amount, `Remboursement partiel, réclamation ${c.number}`);
    const status: InvoiceStatus = 'pending';
    const error: string | null = null;
    await tx
      .insert(invoices)
      .values({
        kind: original.kind,
        type: 'FA',
        orderId: original.orderId,
        shopId: original.shopId,
        clientId: original.clientId,
        claimId,
        originalInvoiceId: original.id,
        status,
        error,
        items,
        total: full ? original.total : amount,
        seller: original.seller,
        buyer: original.buyer,
        paymentType: original.paymentType,
        environment: original.environment,
        shareToken: randomBytes(18).toString('base64url'),
      })
      .onConflictDoNothing();
  }

  /* ---------- Émission ---------- */

  /** Traite les factures en attente. Une facture restée « en cours » plus de 5 minutes (arrêt du serveur) est reprise. */
  async dispatchOnce(limit = 10): Promise<number> {
    if (this.running) return this.running;
    this.running = (async () => {
      const claimed = await this.db.execute<{ id: string }>(sql`
        update invoices set status = 'issuing', locked_at = now(), attempts = attempts + 1, updated_at = now()
        where id in (
          select id from invoices
          where (status = 'pending' and next_attempt_at <= now()) or (status = 'issuing' and locked_at < now() - interval '5 minutes')
          order by created_at limit ${limit} for update skip locked)
        returning id`);
      for (const { id } of claimed.rows) {
        await this.issue(id).catch(async (e) => {
          this.logger.error(`Facture ${id} : ${(e as Error).message}`);
          await this.retryLater(id, 'Erreur interne pendant l’émission.').catch(() => null);
        });
      }
      return claimed.rows.length;
    })().finally(() => (this.running = null));
    return this.running;
  }

  private async issue(id: string) {
    const [inv] = await this.db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv || inv.status !== 'issuing') return;
    if (inv.kind === 'konect') return this.markIssued(inv, {});
    return this.issueEmecef(inv);
  }

  private async issueEmecef(inv: InvoiceRow) {
    const s = await this.settingsRow(inv.shopId);
    if (!s?.emcfEnabled || !s.emcfToken || !s.ifu) {
      return this.fail(inv, 'La facture normalisée a été désactivée dans les réglages de la boutique. Relancez : KÓNÉCT établira la facture.');
    }
    // L'avoir ne part qu'une fois la facture d'origine certifiée.
    let reference: string | undefined;
    if (inv.type === 'FA') {
      const [orig] = await this.db.select().from(invoices).where(eq(invoices.id, inv.originalInvoiceId!));
      if (orig?.status !== 'issued' || !orig.security?.codeMECeFDGI) return this.retryLater(inv.id, 'En attente de la certification de la facture d’origine.');
      reference = orig.security.codeMECeFDGI.replace(/-/g, '');
    }
    const client = this.client(s);
    let uid = inv.emcfUid;
    try {
      if (!uid) {
        const body: EmcfInvoiceRequest = {
          ifu: s.ifu,
          type: inv.type as 'FV' | 'FA',
          items: inv.items.map((i) => ({ name: i.name.slice(0, 100), price: i.unitPrice, quantity: i.quantity, taxGroup: i.taxGroup ?? s.defaultTaxGroup })),
          operator: { name: OPERATOR },
          payment: [{ name: inv.paymentType ?? s.paymentType, amount: inv.total }],
        };
        const buyer = inv.buyer as { name?: string; phone?: string | null; ifu?: string };
        if (inv.type === 'FV') body.client = { name: (buyer.name ?? 'Client').slice(0, 100), contact: buyer.phone?.replace(/\s/g, '') ?? undefined, ...(buyer.ifu && { ifu: buyer.ifu }) };
        if (reference) body.reference = reference;
        const res = await client.create(body);
        if (!res.uid) throw new EmcfError(422, 'Réponse e-MECeF sans identifiant de facture.');
        if (res.total !== undefined && Number(res.total) !== inv.total) {
          await client.cancel(res.uid).catch(() => null);
          return this.fail(inv, `La DGI calcule ${res.total} FCFA pour ${inv.total} FCFA payés : vérifiez les groupes de taxe des produits.`);
        }
        uid = res.uid;
        const { uid: _u, ...totals } = res;
        await this.db.update(invoices).set({ emcfUid: uid, emcfTotals: totals, updatedAt: new Date() }).where(eq(invoices.id, inv.id));
      }
      const sec = await client.confirm(uid);
      if (!sec.codeMECeFDGI || !sec.qrCode) throw new EmcfError(422, 'Réponse e-MECeF sans code MECeF/DGI.');
      return this.markIssued(inv, {
        emcfUid: uid,
        security: { codeMECeFDGI: sec.codeMECeFDGI, qrCode: sec.qrCode, nim: sec.nim ?? s.emcfNim ?? '', counters: sec.counters ?? '', dateTime: sec.dateTime ?? '' },
      });
    } catch (err) {
      if (!(err instanceof EmcfError)) throw err;
      const confirming = Boolean(uid);
      if (err.unreachable) {
        if (inv.attempts >= MAX_ATTEMPTS) {
          return confirming
            ? this.review(inv, `La DGI n’a pas répondu à la finalisation (${err.message}). Vérifiez dans l’espace e-MECeF si la facture a été certifiée.`)
            : this.fail(inv, `La DGI n’a pas répondu après ${inv.attempts} essais (${err.message}).`);
        }
        return this.retryLater(inv.id, err.message, inv.attempts);
      }
      // Refus net de la DGI. À la finalisation, après une coupure, la facture a pu être certifiée : on ne la recrée pas.
      if (confirming && inv.attempts > 1) return this.review(inv, `La DGI refuse la finalisation (${err.message}) : la facture a peut-être déjà été certifiée.`);
      if (confirming) await client.cancel(uid!).catch(() => null);
      return this.fail(inv, err.message);
    }
  }

  private async nextNumber(exec: Exec, type: string) {
    const [{ n }] = (await exec.execute<{ n: string }>(sql`select nextval('invoice_number_seq')::text as n`)).rows;
    return `${type === 'FA' ? 'AV' : 'F'}-${new Date().getFullYear()}-${n.padStart(6, '0')}`;
  }

  private async markIssued(inv: InvoiceRow, extra: Partial<InvoiceRow>) {
    await this.db.transaction(async (tx) => {
      const number = inv.number ?? (await this.nextNumber(tx, inv.type));
      const now = new Date();
      await tx
        .update(invoices)
        .set({ ...extra, number, status: 'issued', error: null, issuedAt: now, lockedAt: null, updatedAt: now })
        .where(eq(invoices.id, inv.id));
      const [o] = await tx.select({ number: orders.number }).from(orders).where(eq(orders.id, inv.orderId));
      const what = inv.type === 'FA' ? 'Facture d’avoir' : inv.kind === 'emecef' ? 'Facture normalisée' : 'Facture';
      await this.notifications.notify(
        {
          userId: inv.clientId,
          kind: 'invoice.issued',
          title: `${what} ${number}`,
          body: `Pour la commande ${o.number} : ${inv.total} FCFA.`,
          link: { invoiceId: inv.id, url: `#/facture/${inv.id}` },
        },
        tx,
      );
    });
  }

  private async retryLater(id: string, message: string, attempts = 1) {
    const delay = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
    await this.db
      .update(invoices)
      .set({ status: 'pending', error: message, lockedAt: null, nextAttemptAt: new Date(Date.now() + delay), updatedAt: new Date() })
      .where(eq(invoices.id, id));
  }

  private async fail(inv: InvoiceRow, message: string) {
    await this.db.update(invoices).set({ status: 'failed', error: message, lockedAt: null, emcfUid: null, updatedAt: new Date() }).where(eq(invoices.id, inv.id));
    await this.tellShop(inv, `Facture de ${await this.orderNumber(inv)} non établie`, message);
  }

  private async review(inv: InvoiceRow, message: string) {
    await this.db.update(invoices).set({ status: 'needs_review', error: message, lockedAt: null, updatedAt: new Date() }).where(eq(invoices.id, inv.id));
    await this.tellShop(inv, `Facture de ${await this.orderNumber(inv)} à vérifier`, message);
    await this.notifications.notifyRoles(adminRolesFor('orders.oversee'), { kind: 'invoice.review', title: 'Facture normalisée à vérifier', body: message, link: { invoiceId: inv.id } });
  }

  private async orderNumber(inv: InvoiceRow) {
    const [o] = await this.db.select({ number: orders.number }).from(orders).where(eq(orders.id, inv.orderId));
    return o?.number ?? 'la commande';
  }

  private async tellShop(inv: InvoiceRow, title: string, body: string) {
    const staff = await this.db
      .select({ userId: shopMembers.userId })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, inv.shopId), eq(shopMembers.status, 'active'), inArray(shopMembers.role, ['owner', 'accounting'])));
    for (const m of staff) if (m.userId) await this.notifications.notify({ userId: m.userId, kind: 'invoice.failed', title, body, link: { invoiceId: inv.id, url: '#/b/factures' } });
  }

  /* ---------- Consultation ---------- */

  view(inv: InvoiceRow, orderNumber: string, opts: { publicView?: boolean; staff?: boolean } = {}) {
    const buyer = inv.buyer as { name?: string; phone?: string | null; ifu?: string };
    return {
      id: inv.id,
      number: inv.number,
      kind: inv.kind,
      kindLabel: inv.kind === 'emecef' ? 'Facture normalisée (e-MECeF)' : 'Facture KÓNÉCT (non normalisée)',
      type: inv.type,
      typeLabel: inv.type === 'FA' ? 'Facture d’avoir' : 'Facture de vente',
      status: inv.status as InvoiceStatus,
      statusLabel: STATUS_LABELS[inv.status as InvoiceStatus],
      orderId: inv.orderId,
      orderNumber,
      items: inv.items,
      total: inv.total,
      seller: inv.seller,
      buyer: opts.publicView ? { name: buyer.name ?? 'Client', ...(buyer.ifu && { ifu: buyer.ifu }) } : buyer,
      payment: PAYMENT_LABELS[inv.paymentType ?? ''] ?? inv.paymentType,
      test: inv.environment === 'test',
      emecef: inv.security ? { ...inv.security } : null,
      totals: inv.emcfTotals,
      issuedAt: inv.issuedAt,
      createdAt: inv.createdAt,
      shareToken: inv.status === 'issued' ? inv.shareToken : null,
      error: opts.publicView ? null : inv.error,
      notice:
        inv.kind === 'emecef'
          ? inv.environment === 'test'
            ? 'Facture de la plateforme de test de la DGI : sans valeur fiscale.'
            : 'Facture normalisée certifiée par la DGI (e-MECeF). Vérifiable sur le site de la DGI avec son code MECeF/DGI.'
          : 'Facture établie par KÓNÉCT pour le compte de la boutique. Ce document n’est pas une facture normalisée DGI.',
    };
  }

  private async withOrder(rows: InvoiceRow[], opts: { publicView?: boolean; staff?: boolean } = {}) {
    if (!rows.length) return [];
    const nums = await this.db
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(inArray(orders.id, [...new Set(rows.map((r) => r.orderId))]));
    const map = new Map(nums.map((n) => [n.id, n.number]));
    return rows.map((r) => this.view(r, map.get(r.orderId) ?? '', opts));
  }

  async forOrder(user: AuthUser, orderId: string) {
    const [o] = await this.db.select({ clientId: orders.clientId }).from(orders).where(eq(orders.id, orderId));
    if (!o || o.clientId !== user.id) throw Errors.notFound('Commande');
    const rows = await this.db.select().from(invoices).where(eq(invoices.orderId, orderId)).orderBy(invoices.createdAt);
    // Le client voit ses factures émises ou en préparation, pas les incidents techniques.
    return (await this.withOrder(rows)).map((v) => ({ ...v, error: null }));
  }

  /** Une facture : son client, la boutique (lecture des factures) ou l'équipe. */
  async get(user: AuthUser, id: string) {
    const [inv] = await this.db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv) throw Errors.notFound('Facture');
    const staff = user.roles.some((r) => (adminRolesFor('orders.oversee') as string[]).includes(r));
    if (inv.clientId !== user.id && !staff) await this.access.require(inv.shopId, user.id, 'invoices.read');
    const [v] = await this.withOrder([inv], { staff });
    return inv.clientId === user.id && !staff ? { ...v, error: null } : v;
  }

  /** Lien de partage : la facture émise, sans le téléphone du client. */
  async publicGet(token: string) {
    const [inv] = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.shareToken, token), eq(invoices.status, 'issued')));
    if (!inv) throw Errors.notFound('Facture');
    const [v] = await this.withOrder([inv], { publicView: true });
    return v;
  }

  async shopList(shopId: string, userId: string, q: InvoiceListQuery) {
    await this.access.require(shopId, userId, 'invoices.read');
    const rows = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.shopId, shopId), q.status ? eq(invoices.status, q.status) : undefined, q.orderId ? eq(invoices.orderId, q.orderId) : undefined))
      .orderBy(sql`case when ${invoices.status} in ('failed', 'needs_review') then 0 else 1 end`, desc(invoices.createdAt))
      .limit(pageLimit(q.limit));
    return this.withOrder(rows);
  }

  /** La boutique relance une facture non émise, après avoir corrigé ses réglages. Le mode suit les réglages du moment. */
  async retry(shopId: string, user: AuthUser, id: string, ip: string | null) {
    await this.access.require(shopId, user.id, 'invoices.manage');
    return this.requeue(id, user, ip, { shopId, allowReview: false });
  }

  async adminList(q: InvoiceListQuery) {
    const rows = await this.db
      .select()
      .from(invoices)
      .where(q.status ? eq(invoices.status, q.status) : undefined)
      .orderBy(sql`case when ${invoices.status} in ('failed', 'needs_review') then 0 else 1 end`, desc(invoices.createdAt))
      .limit(pageLimit(q.limit));
    const names = await this.db
      .select({ id: shops.id, name: shops.name })
      .from(shops)
      .where(inArray(shops.id, rows.length ? [...new Set(rows.map((r) => r.shopId))] : ['00000000-0000-0000-0000-000000000000']));
    const map = new Map(names.map((n) => [n.id, n.name]));
    return (await this.withOrder(rows, { staff: true })).map((v, i) => ({ ...v, shopName: map.get(rows[i].shopId) ?? '' }));
  }

  /** L'équipe relance, y compris une facture « à vérifier » (la finalisation reprend sur la même demande DGI). */
  async adminRetry(user: AuthUser, id: string, ip: string | null) {
    return this.requeue(id, user, ip, { allowReview: true });
  }

  private async requeue(id: string, user: AuthUser, ip: string | null, o: { shopId?: string; allowReview: boolean }) {
    const [inv] = await this.db.select().from(invoices).where(eq(invoices.id, id));
    if (!inv || (o.shopId && inv.shopId !== o.shopId)) throw Errors.notFound('Facture');
    const allowed: string[] = o.allowReview ? ['failed', 'needs_review'] : ['failed'];
    if (!allowed.includes(inv.status)) {
      throw Errors.conflict('INVOICE_NOT_RETRYABLE', inv.status === 'needs_review' ? 'Cette facture doit être vérifiée par l’équipe KÓNÉCT.' : 'Cette facture n’est pas en échec.');
    }
    const s = await this.settingsRow(inv.shopId);
    // Une vente sans facture certifiée peut passer à la facture KÓNÉCT si la boutique a coupé l'e-MECeF.
    const kind = inv.type === 'FV' && inv.status === 'failed' ? (s?.emcfEnabled && s.emcfToken && s.ifu ? 'emecef' : 'konect') : inv.kind;
    const items = kind === 'emecef' ? inv.items.map((i) => ({ ...i, taxGroup: i.taxGroup ?? s!.defaultTaxGroup })) : inv.items;
    await this.db
      .update(invoices)
      .set({
        status: 'pending',
        kind,
        items,
        environment: kind === 'emecef' ? s!.emcfEnvironment : inv.environment,
        paymentType: kind === 'emecef' && inv.type === 'FV' ? s!.paymentType : kind === 'konect' ? 'KONECT' : inv.paymentType,
        attempts: 0,
        error: null,
        emcfUid: inv.status === 'needs_review' ? inv.emcfUid : null,
        nextAttemptAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, id));
    await this.audit.log({ actorId: user.id, action: 'invoice.retried', targetType: 'invoice', targetId: id, ip, metadata: { kind } });
    this.kick();
    const [after] = await this.db.select().from(invoices).where(eq(invoices.id, id));
    return (await this.withOrder([after], { staff: true }))[0];
  }
}

/**
 * Avoir partiel : le montant remboursé est réparti entre les groupes de taxe de la facture d'origine,
 * au prorata de leur part du total ; l'arrondi va au groupe le plus important, pour retomber exactement sur le montant.
 */
export function proRataCredit(items: Item[], amount: number, label: string): Item[] {
  const byGroup = new Map<string | null, number>();
  for (const i of items) byGroup.set(i.taxGroup ?? null, (byGroup.get(i.taxGroup ?? null) ?? 0) + i.total);
  const total = [...byGroup.values()].reduce((a, b) => a + b, 0);
  if (total <= 0) return [{ name: label, quantity: 1, unitPrice: amount, total: amount, taxGroup: null }];
  const groups = [...byGroup.entries()].sort((a, b) => b[1] - a[1]);
  const shares = groups.map(([g, v]) => ({ g, v: Math.floor((amount * v) / total) }));
  shares[0].v += amount - shares.reduce((a, s) => a + s.v, 0);
  const many = shares.filter((s) => s.v > 0).length > 1;
  return shares.filter((s) => s.v > 0).map((s) => ({ name: many && s.g ? `${label} (groupe ${s.g})` : label, quantity: 1, unitPrice: s.v, total: s.v, taxGroup: s.g }));
}
