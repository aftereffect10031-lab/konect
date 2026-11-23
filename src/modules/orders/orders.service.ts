import { requireAccountType, requireTerms } from '../../common/account-type';
import { Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import {
  addresses,
  commissionRates,
  deliveries,
  driverProfiles,
  driverZones,
  orderItems,
  orders,
  products,
  productVariants,
  shopMembers,
  shops,
  users,
  zones,
} from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { adminRolesFor, ShopPermission } from '../../common/auth/permissions';
import { AppError, Errors, requireReason } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { pageLimit } from '../../common/util';
import { DeliveryService } from '../delivery/delivery.module';
import { CatalogService } from '../shops/catalog.service';
import { MerchandisingService } from '../shops/merchandising';
import { priceProduct } from '../shops/promotions';
import { ShopAccessService } from '../shops/shop-access.service';
import { ACCOUNTS, LedgerService, PostingLine } from '../wallet/ledger.service';
import { InvoicesService } from '../invoices/invoices.service';
import { DispatchService } from './dispatch';
import { CheckoutDto, OrderListQuery } from './orders.dto';
import { TrackingHub } from './tracking';

export type OrderRow = typeof orders.$inferSelect;

export const ORDER_ACCOUNTS = {
  escrow: (orderId: string) => `order:${orderId}:escrow`,
  shop: (shopId: string) => `shop:${shopId}:balance`,
  driver: (driverId: string) => `driver:${driverId}:balance`,
  commissions: 'platform:revenue:commissions',
};

const ACTIVE = ['placed', 'accepted', 'ready', 'in_delivery'];
export const STATUS_LABELS: Record<string, string> = {
  placed: 'En attente de la boutique',
  accepted: 'En préparation',
  ready: 'Prête',
  in_delivery: 'En livraison',
  delivered: 'Livrée',
  collected: 'Retirée en boutique',
  rejected: 'Refusée par la boutique',
  cancelled: 'Annulée',
};

const commission = (amount: number, bps: number) => Math.floor((amount * bps) / 10_000);

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: LedgerService,
    private readonly delivery: DeliveryService,
    private readonly catalog: CatalogService,
    private readonly merch: MerchandisingService,
    private readonly access: ShopAccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly hub: TrackingHub,
    private readonly invoices: InvoicesService,
    private readonly dispatch: DispatchService,
  ) {}

  async currentRate(kind: 'shop' | 'driver', exec: Exec = this.db): Promise<number> {
    const [r] = await exec
      .select({ bps: commissionRates.rateBps })
      .from(commissionRates)
      .where(and(eq(commissionRates.kind, kind), lte(commissionRates.effectiveFrom, new Date())))
      .orderBy(desc(commissionRates.effectiveFrom), desc(commissionRates.createdAt))
      .limit(1);
    return r?.bps ?? 0;
  }

  /* ---------- Passage de commande ---------- */

  /**
   * Une commande par boutique du panier. Le total est prélevé sur le portefeuille et bloqué jusqu'à la remise du colis ;
   * le stock est réservé dans la même transaction. Rejouer le même checkoutId ne paie pas deux fois.
   */
  async checkout(user: AuthUser, dto: CheckoutDto, ip: string | null) {
    requireAccountType(user, 'client');
    requireTerms(user);
    const existing = await this.db.select().from(orders).where(and(eq(orders.checkoutId, dto.checkoutId), eq(orders.clientId, user.id)));
    if (existing.length) return { checkoutId: dto.checkoutId, orders: await Promise.all(existing.map((o) => this.clientView(o))) };

    const qty = new Map<string, number>();
    for (const l of dto.items) qty.set(l.variantId, (qty.get(l.variantId) ?? 0) + l.quantity);
    if ([...qty.values()].some((n) => n > 99)) throw Errors.badRequest('QUANTITY_TOO_HIGH', '99 unités au plus par article.');

    const rows = await this.db
      .select({ variant: productVariants, product: products, shop: shops })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .innerJoin(shops, eq(shops.id, products.shopId))
      .where(and(inArray(productVariants.id, [...qty.keys()]), this.catalog.productVisible()));
    if (rows.length !== qty.size) throw Errors.badRequest('ITEM_UNAVAILABLE', 'Un article du panier n’est plus en vente.');

    // Contrôle préalable, pour annoncer une rupture avant de parler d'argent ; la réservation reste atomique plus bas.
    const short = rows.find((r) => r.variant.stock < qty.get(r.variant.id)!);
    if (short) {
      throw Errors.conflict('OUT_OF_STOCK', `Stock insuffisant pour « ${short.product.name} (${short.variant.label}) ».`, { variantId: short.variant.id, available: short.variant.stock });
    }

    let address: typeof addresses.$inferSelect | undefined;
    if (dto.fulfillment === 'delivery') {
      if (!dto.addressId) throw Errors.badRequest('ADDRESS_REQUIRED', 'Choisissez une adresse de livraison.');
      [address] = await this.db.select().from(addresses).where(and(eq(addresses.id, dto.addressId), eq(addresses.userId, user.id)));
      if (!address) throw Errors.notFound('Adresse');
    }

    const byShop = new Map<string, typeof rows>();
    for (const r of rows) byShop.set(r.shop.id, [...(byShop.get(r.shop.id) ?? []), r]);
    const promos = await this.merch.activePromotions([...byShop.keys()]);
    const shopRate = await this.currentRate('shop');

    const plans: { shop: typeof shops.$inferSelect; lines: { r: (typeof rows)[number]; q: number; unit: number }[]; fee: number; distanceKm: number; items: number }[] = [];
    for (const [shopId, shopRows] of byShop) {
      const shop = shopRows[0].shop;
      let fee = 0;
      let distanceKm = 0;
      if (dto.fulfillment === 'delivery') {
        const q = await this.delivery.quoteFor(user.id, { shopId, addressId: dto.addressId! });
        fee = q.fee;
        distanceKm = q.distanceKm;
      } else if (!shop.pickupEnabled) {
        throw Errors.badRequest('PICKUP_NOT_AVAILABLE', `${shop.name} ne propose pas le retrait sur place.`);
      }
      const shopPromos = promos.filter((p) => p.shopId === shopId);
      const lines = shopRows.map((r) => ({ r, q: qty.get(r.variant.id)!, unit: priceProduct(r.product, shopPromos).price }));
      plans.push({ shop, lines, fee, distanceKm, items: lines.reduce((s, l) => s + l.unit * l.q, 0) });
    }
    const grandTotal = plans.reduce((s, p) => s + p.items + p.fee, 0);

    const created = await this.db.transaction(async (tx) => {
      // Verrou sur le portefeuille : deux paniers payés en même temps ne dépensent pas deux fois le même solde.
      const walletCode = ACCOUNTS.userWallet(user.id);
      await this.ledger.account(tx, walletCode, 'liability', user.id);
      await tx.execute(sql`select id from ledger_accounts where code = ${walletCode} for update`);
      const balance = await this.ledger.walletBalance(user.id, tx);
      if (balance < grandTotal) {
        throw new AppError(402, 'INSUFFICIENT_BALANCE', `Solde insuffisant : il manque ${grandTotal - balance} FCFA. Rechargez votre portefeuille.`, {
          balance,
          total: grandTotal,
          missing: grandTotal - balance,
        });
      }
      const out: OrderRow[] = [];
      for (const plan of plans) {
        for (const l of plan.lines) {
          const ok = await tx
            .update(productVariants)
            .set({ stock: sql`${productVariants.stock} - ${l.q}` })
            .where(and(eq(productVariants.id, l.r.variant.id), sql`${productVariants.stock} >= ${l.q}`))
            .returning({ id: productVariants.id });
          if (!ok.length) {
            throw Errors.conflict('OUT_OF_STOCK', `Stock insuffisant pour « ${l.r.product.name} (${l.r.variant.label}) ».`, { variantId: l.r.variant.id, available: l.r.variant.stock });
          }
        }
        const [{ n }] = (await tx.execute(sql`select nextval('order_number_seq')::text as n`)).rows as { n: string }[];
        const [order] = await tx
          .insert(orders)
          .values({
            number: `K${n}`,
            checkoutId: dto.checkoutId,
            clientId: user.id,
            shopId: plan.shop.id,
            fulfillment: dto.fulfillment,
            addressSnapshot: address
              ? { id: address.id, label: address.label, details: address.details, zoneCode: address.zoneCode, latitude: address.latitude, longitude: address.longitude, distanceKm: plan.distanceKm }
              : null,
            itemsTotal: plan.items,
            deliveryFee: plan.fee,
            total: plan.items + plan.fee,
            shopCommissionBps: shopRate,
            handoverCode: String(randomInt(0, 10_000)).padStart(4, '0'),
            note: dto.note?.trim() ?? '',
          })
          .returning();
        await tx.insert(orderItems).values(
          plan.lines.map((l) => ({
            orderId: order.id,
            productId: l.r.product.id,
            variantId: l.r.variant.id,
            name: l.r.product.name,
            variantLabel: l.r.variant.label,
            unitPrice: l.unit,
            regularUnitPrice: l.r.product.price,
            quantity: l.q,
            lineTotal: l.unit * l.q,
          })),
        );
        await this.ledger.post(tx, {
          kind: 'order.payment',
          reference: order.id,
          memo: `Commande ${order.number}`,
          createdBy: user.id,
          lines: [
            { code: walletCode, kind: 'liability', ownerUserId: user.id, amount: order.total },
            { code: ORDER_ACCOUNTS.escrow(order.id), kind: 'liability', amount: -order.total },
          ],
        });
        await this.audit.log({ actorId: user.id, action: 'order.placed', targetType: 'order', targetId: order.id, ip, metadata: { total: order.total, shopId: plan.shop.id } }, tx);
        await this.notifyShop(tx, plan.shop.id, { kind: 'order.placed', title: `Nouvelle commande ${order.number}`, body: `${order.itemsTotal} FCFA d’articles, ${order.fulfillment === 'pickup' ? 'retrait en boutique' : 'à livrer'}.`, link: { orderId: order.id } });
        out.push(order);
      }
      return out;
    });
    return { checkoutId: dto.checkoutId, orders: await Promise.all(created.map((o) => this.clientView(o))) };
  }

  /* ---------- Lecture ---------- */

  private async items(orderId: string) {
    return this.db
      .select({ productId: orderItems.productId, name: orderItems.name, variantLabel: orderItems.variantLabel, unitPrice: orderItems.unitPrice, regularUnitPrice: orderItems.regularUnitPrice, quantity: orderItems.quantity, lineTotal: orderItems.lineTotal })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
  }

  private base(o: OrderRow) {
    return {
      id: o.id,
      number: o.number,
      checkoutId: o.checkoutId,
      status: o.status,
      statusLabel: STATUS_LABELS[o.status],
      fulfillment: o.fulfillment,
      itemsTotal: o.itemsTotal,
      deliveryFee: o.deliveryFee,
      total: o.total,
      note: o.note,
      closedReason: o.closedReason,
      missingReportedAt: o.missingReportedAt,
      missingStage: o.missingStage,
      address: o.addressSnapshot,
      createdAt: o.createdAt,
      acceptedAt: o.acceptedAt,
      readyAt: o.readyAt,
      completedAt: o.completedAt,
    };
  }

  async clientView(o: OrderRow) {
    const [s] = await this.db.select({ shop: shops, zoneName: zones.name }).from(shops).innerJoin(zones, eq(zones.code, shops.zoneCode)).where(eq(shops.id, o.shopId));
    const [d] = await this.db.select({ status: deliveries.status, driverId: deliveries.driverId }).from(deliveries).where(eq(deliveries.orderId, o.id));
    const opensAt = await this.missingOpensAt(o);
    return {
      ...this.base(o),
      // Le code ne sert qu'au moment de la remise : la personne le donne (ou montre son QR) au livreur ou à la boutique.
      handoverCode: ACTIVE.includes(o.status) ? o.handoverCode : null,
      items: await this.items(o.id),
      shop: this.catalog.publicShop(s.shop, s.zoneName),
      delivery: d ? { status: d.status, hasDriver: Boolean(d.driverId) } : null,
      missing: opensAt ? { opensAt, open: opensAt.getTime() <= Date.now() } : null,
    };
  }

  async mine(userId: string, q: OrderListQuery) {
    const rows = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.clientId, userId), q.state === 'active' ? inArray(orders.status, ACTIVE) : q.state === 'done' ? sql`${orders.status} not in ('placed','accepted','ready','in_delivery')` : undefined))
      .orderBy(desc(orders.createdAt))
      .limit(pageLimit(q.limit));
    return Promise.all(rows.map((o) => this.clientView(o)));
  }

  async getForClient(userId: string, orderId: string) {
    const [o] = await this.db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.clientId, userId)));
    if (!o) throw Errors.notFound('Commande');
    return this.clientView(o);
  }

  private async shopOrder(shopId: string, orderId: string) {
    const [o] = await this.db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.shopId, shopId)));
    if (!o) throw Errors.notFound('Commande');
    return o;
  }

  async shopView(o: OrderRow) {
    const [client] = await this.db.select({ name: users.fullName, phone: users.phone }).from(users).where(eq(users.id, o.clientId));
    const [d] = await this.db.select().from(deliveries).where(eq(deliveries.orderId, o.id));
    let driver = null;
    if (d?.driverId) {
      const [dr] = await this.db.select({ name: users.fullName, phone: users.phone, plate: driverProfiles.plate }).from(users).leftJoin(driverProfiles, eq(driverProfiles.userId, users.id)).where(eq(users.id, d.driverId));
      driver = { name: dr?.name, phone: dr ? formatBeninPhone(dr.phone) : null, plate: dr?.plate ?? null };
    }
    const shopCommission = commission(o.itemsTotal, o.shopCommissionBps);
    return {
      ...this.base(o),
      items: await this.items(o.id),
      client: { name: client?.name ?? 'Client', phone: client ? formatBeninPhone(client.phone) : null },
      delivery: d ? { status: d.status, distanceKm: d.distanceKm, driver, returnStatus: d.returnStatus, returnedAt: d.returnedAt } : null,
      payout: { itemsTotal: o.itemsTotal, commissionBps: o.shopCommissionBps, commission: shopCommission, net: o.itemsTotal - shopCommission },
    };
  }

  async shopOrders(shopId: string, userId: string, q: OrderListQuery) {
    await this.access.require(shopId, userId, 'orders.read');
    const rows = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.shopId, shopId), q.state === 'active' ? inArray(orders.status, ACTIVE) : q.state === 'done' ? sql`${orders.status} not in ('placed','accepted','ready','in_delivery')` : undefined))
      .orderBy(desc(orders.createdAt))
      .limit(pageLimit(q.limit));
    return Promise.all(rows.map((o) => this.shopView(o)));
  }

  async shopOrderDetail(shopId: string, userId: string, orderId: string) {
    await this.access.require(shopId, userId, 'orders.read');
    return this.shopView(await this.shopOrder(shopId, orderId));
  }

  /** Solde dû à la boutique pour les commandes remises. Les retraits viendront avec la phase des paiements sortants. */
  async shopBalance(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'orders.read');
    return { balance: -(await this.ledger.rawBalance(ORDER_ACCOUNTS.shop(shopId))), currency: 'XOF' };
  }

  /* ---------- Transitions côté boutique ---------- */

  private async transition(tx: Exec, orderId: string, from: string[], to: string, extra: Partial<OrderRow> = {}) {
    const [o] = await tx
      .update(orders)
      .set({ status: to, updatedAt: new Date(), ...extra })
      .where(and(eq(orders.id, orderId), inArray(orders.status, from)))
      .returning();
    if (!o) throw Errors.conflict('ORDER_STATE_CHANGED', 'Cette commande a déjà changé d’état. Rafraîchissez.');
    return o;
  }

  private async shopAction(shopId: string, userId: string, orderId: string, perm: ShopPermission = 'orders.manage') {
    await this.access.require(shopId, userId, perm);
    return this.shopOrder(shopId, orderId);
  }

  async accept(shopId: string, userId: string, orderId: string, ip: string | null) {
    await this.shopAction(shopId, userId, orderId);
    const o = await this.db.transaction(async (tx) => {
      const o = await this.transition(tx, orderId, ['placed'], 'accepted', { acceptedAt: new Date() });
      await this.audit.log({ actorId: userId, action: 'order.accepted', targetType: 'order', targetId: orderId, ip }, tx);
      await this.notifications.notify({ userId: o.clientId, kind: 'order.accepted', title: `Commande ${o.number} acceptée`, body: 'La boutique prépare votre commande.', link: { orderId } }, tx);
      return o;
    });
    this.hub.emit(orderId);
    return this.shopView(o);
  }

  async reject(shopId: string, userId: string, orderId: string, rawReason: string, ip: string | null) {
    const reason = requireReason(rawReason);
    await this.shopAction(shopId, userId, orderId);
    const o = await this.db.transaction(async (tx) => {
      const o = await this.transition(tx, orderId, ['placed', 'accepted'], 'rejected', { closedReason: reason, completedAt: new Date() });
      await this.refund(tx, o, userId);
      await this.audit.log({ actorId: userId, action: 'order.rejected', targetType: 'order', targetId: orderId, reason, ip }, tx);
      await this.notifications.notify(
        { userId: o.clientId, kind: 'order.rejected', title: `Commande ${o.number} refusée`, body: `${reason}. ${o.total} FCFA ont été rendus à votre portefeuille.`, link: { orderId } },
        tx,
      );
      return o;
    });
    this.hub.emit(orderId);
    return this.shopView(o);
  }

  /** Commande prête : pour une livraison, la course est proposée aux livreurs de la zone ; pour un retrait, le client est prévenu. */
  async ready(shopId: string, userId: string, orderId: string, ip: string | null) {
    const current = await this.shopAction(shopId, userId, orderId);
    const [shop] = await this.db.select().from(shops).where(eq(shops.id, shopId));
    if (current.fulfillment === 'delivery' && (shop.latitude == null || shop.longitude == null)) {
      throw Errors.badRequest('SHOP_LOCATION_MISSING', 'Placez d’abord votre boutique sur la carte.');
    }
    const o = await this.db.transaction(async (tx) => {
      const o = await this.transition(tx, orderId, ['accepted'], 'ready', { readyAt: new Date() });
      if (o.fulfillment === 'delivery') {
        const a = o.addressSnapshot as { latitude: number; longitude: number; distanceKm: number };
        const [created] = await tx.insert(deliveries).values({
          orderId,
          fee: o.deliveryFee,
          distanceKm: a.distanceKm,
          zoneCode: shop.zoneCode,
          pickupLat: shop.latitude!,
          pickupLng: shop.longitude!,
          dropoffLat: a.latitude,
          dropoffLng: a.longitude,
        }).returning({ id: deliveries.id });
        // D'abord au livreur en ligne le plus proche, seul, puis au suivant ; enfin à tous les livreurs de la zone.
        await this.dispatch.next(tx, created.id);
        await this.notifications.notify({ userId: o.clientId, kind: 'order.ready', title: `Commande ${o.number} prête`, body: 'Nous cherchons un livreur.', link: { orderId } }, tx);
      } else {
        await this.notifications.notify(
          { userId: o.clientId, kind: 'order.ready_pickup', title: `Commande ${o.number} prête`, body: `Venez la chercher chez ${shop.name}. Code de retrait : ${o.handoverCode}.`, link: { orderId } },
          tx,
        );
      }
      await this.audit.log({ actorId: userId, action: 'order.ready', targetType: 'order', targetId: orderId, ip }, tx);
      return o;
    });
    this.hub.emit(orderId);
    return this.shopView(o);
  }

  /** Retrait en boutique : la boutique saisit le code du client, la commande est réglée. */
  async collect(shopId: string, userId: string, orderId: string, code: string, ip: string | null, via: 'code' | 'qr' = 'code') {
    const current = await this.shopAction(shopId, userId, orderId);
    if (current.fulfillment !== 'pickup') throw Errors.badRequest('NOT_A_PICKUP', 'Cette commande est à livrer.');
    await this.checkCode(current, code);
    const o = await this.db.transaction(async (tx) => {
      const o = await this.transition(tx, orderId, ['ready'], 'collected', { completedAt: new Date() });
      await this.settle(tx, o, null);
      await this.invoices.enqueueSale(tx, o);
      await this.audit.log({ actorId: userId, action: 'order.collected', targetType: 'order', targetId: orderId, ip, metadata: { via } }, tx);
      await this.notifications.notify({ userId: o.clientId, kind: 'order.collected', title: `Commande ${o.number} retirée`, body: 'Merci et à bientôt.', link: { orderId } }, tx);
      return o;
    });
    this.hub.emit(orderId);
    this.invoices.kick();
    return this.shopView(o);
  }

  /** Annulation par le client, tant que la boutique n'a pas accepté. */
  async cancel(userId: string, orderId: string, ip: string | null) {
    const [current] = await this.db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.clientId, userId)));
    if (!current) throw Errors.notFound('Commande');
    if (current.status !== 'placed') throw Errors.conflict('CANNOT_CANCEL', 'La boutique a déjà accepté cette commande : contactez-la ou le support.');
    const o = await this.db.transaction(async (tx) => {
      const o = await this.transition(tx, orderId, ['placed'], 'cancelled', { closedReason: 'Annulée par le client', completedAt: new Date() });
      await this.refund(tx, o, userId);
      await this.audit.log({ actorId: userId, action: 'order.cancelled', targetType: 'order', targetId: orderId, ip }, tx);
      await this.notifyShop(tx, o.shopId, { kind: 'order.cancelled', title: `Commande ${o.number} annulée`, body: 'Le client a annulé avant acceptation.', link: { orderId } });
      return o;
    });
    this.hub.emit(orderId);
    return this.clientView(o);
  }

  /* ---------- Argent ---------- */

  /** Vérifie le code de remise ; 5 erreurs bloquent la remise (le support débloque). */
  async checkCode(o: OrderRow, code: string) {
    if (o.codeAttempts >= 5) throw Errors.tooMany('HANDOVER_LOCKED', 'Trop de codes faux : la remise est bloquée. Contactez le support.');
    if (code !== o.handoverCode) {
      const [u] = await this.db.update(orders).set({ codeAttempts: sql`${orders.codeAttempts} + 1` }).where(eq(orders.id, o.id)).returning({ n: orders.codeAttempts });
      throw Errors.badRequest('HANDOVER_CODE_INVALID', 'Code incorrect. Demandez au client le code affiché dans son application.', { attemptsLeft: Math.max(0, 5 - u.n) });
    }
  }

  /** Remise faite : les fonds bloqués vont à la boutique, au livreur et à la plateforme (commissions). */
  async settle(tx: Exec, o: OrderRow, driverId: string | null) {
    const shopCommission = commission(o.itemsTotal, o.shopCommissionBps);
    const driverCommission = driverId ? commission(o.deliveryFee, o.driverCommissionBps) : 0;
    const lines: PostingLine[] = [
      { code: ORDER_ACCOUNTS.escrow(o.id), kind: 'liability', amount: o.total },
      { code: ORDER_ACCOUNTS.shop(o.shopId), kind: 'liability', amount: -(o.itemsTotal - shopCommission) },
    ];
    if (driverId && o.deliveryFee - driverCommission > 0) lines.push({ code: ORDER_ACCOUNTS.driver(driverId), kind: 'liability', ownerUserId: driverId, amount: -(o.deliveryFee - driverCommission) });
    if (shopCommission + driverCommission > 0) lines.push({ code: ORDER_ACCOUNTS.commissions, kind: 'revenue', amount: -(shopCommission + driverCommission) });
    // Sans livreur (retrait), il n'y a pas de frais de livraison : la somme reste nulle.
    await this.ledger.post(tx, { kind: 'order.settlement', reference: o.id, memo: `Règlement ${o.number}`, lines: lines.filter((l) => l.amount !== 0) });
  }

  /** Commande refusée ou annulée : remboursement intégral sur le portefeuille et remise en stock. */
  async refund(tx: Exec, o: OrderRow, actorId: string | null, kind: 'order.refund' | 'order.missing_refund' = 'order.refund') {
    await this.ledger.post(tx, {
      kind,
      reference: o.id,
      memo: kind === 'order.missing_refund' ? `Remboursement ${o.number} (colis non reçu)` : `Remboursement ${o.number}`,
      createdBy: actorId,
      lines: [
        { code: ORDER_ACCOUNTS.escrow(o.id), kind: 'liability', amount: o.total },
        { code: ACCOUNTS.userWallet(o.clientId), kind: 'liability', ownerUserId: o.clientId, amount: -o.total },
      ],
    });
    const items = await tx.select({ variantId: orderItems.variantId, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, o.id));
    for (const i of items) {
      if (i.variantId) await tx.update(productVariants).set({ stock: sql`${productVariants.stock} + ${i.quantity}` }).where(eq(productVariants.id, i.variantId));
    }
    await tx.update(deliveries).set({ status: 'cancelled', updatedAt: new Date() }).where(and(eq(deliveries.orderId, o.id), eq(deliveries.status, 'searching')));
  }

  /* ---------- Colis absent ---------- */

  /** Heure à partir de laquelle le client peut signaler l'absence de son colis (null : pas possible pour cette commande). */
  async missingOpensAt(o: OrderRow): Promise<Date | null> {
    if (!['accepted', 'ready', 'in_delivery'].includes(o.status) || !o.acceptedAt) return null;
    const { missingReportMinutes } = await this.delivery.delays();
    return new Date(o.acceptedAt.getTime() + missingReportMinutes * 60_000);
  }

  /**
   * Le client n'a pas reçu son colis, et ni son code ni son QR n'ont été validés : il est remboursé tout de suite
   * sur son portefeuille (somme qu'il peut ensuite retirer vers son Mobile Money). La boutique et le livreur sont prévenus ;
   * un colis déjà parti avec le livreur doit revenir à la boutique. L'incident compte dans le score de confiance
   * de la boutique (colis jamais parti) ou du livreur (colis en route).
   */
  async reportMissing(user: AuthUser, orderId: string, rawDetails: string | undefined, ip: string | null) {
    const [current] = await this.db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.clientId, user.id)));
    if (!current) throw Errors.notFound('Commande');
    if (['delivered', 'collected'].includes(current.status)) {
      throw Errors.conflict('ORDER_ALREADY_HANDED_OVER', 'Votre code a été validé à la remise de cette commande : pour un problème, faites une réclamation.');
    }
    if (current.status === 'placed') throw Errors.conflict('ORDER_NOT_ACCEPTED', 'La boutique n’a pas encore accepté : annulez la commande, vous serez remboursé tout de suite.');
    const opensAt = await this.missingOpensAt(current);
    if (!opensAt) throw Errors.conflict('ORDER_STATE_CHANGED', 'Cette commande est déjà close.');
    if (opensAt.getTime() > Date.now()) {
      const at = opensAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Porto-Novo' });
      throw Errors.conflict('MISSING_TOO_EARLY', `Votre colis peut encore arriver : vous pourrez signaler son absence à partir de ${at}.`, { opensAt });
    }
    const details = (rawDetails ?? '').trim().slice(0, 500);
    const o = await this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(deliveries).where(eq(deliveries.orderId, orderId)).for('update');
      const stage = d?.status === 'picked_up' ? 'driver' : 'shop';
      const o = await this.transition(tx, orderId, ['accepted', 'ready', 'in_delivery'], 'cancelled', {
        closedReason: 'Colis non reçu, signalé par le client',
        missingReportedAt: new Date(),
        missingStage: stage,
      });
      await this.refund(tx, o, user.id, 'order.missing_refund');
      if (d && ['assigned', 'picked_up'].includes(d.status)) {
        await tx
          .update(deliveries)
          .set({ status: 'cancelled', returnStatus: d.status === 'picked_up' ? 'pending' : null, updatedAt: new Date() })
          .where(eq(deliveries.id, d.id));
        await this.notifications.notify(
          {
            userId: d.driverId!,
            kind: 'mission.cancelled',
            title: `Course ${o.number} annulée`,
            body: d.status === 'picked_up' ? 'Le client signale ne pas avoir reçu son colis : rapportez-le à la boutique.' : 'Le client a été remboursé : ne passez pas prendre ce colis.',
            link: { url: '#/l' },
          },
          tx,
        );
      }
      await this.audit.log({ actorId: user.id, action: 'order.missing_reported', targetType: 'order', targetId: orderId, ip, metadata: { stage, details: details || null } }, tx);
      await this.notifyShop(tx, o.shopId, {
        kind: 'order.missing',
        title: `${o.number} : colis non reçu`,
        body: `${stage === 'driver' ? 'Le colis était chez le livreur, qui doit vous le rapporter.' : 'Le colis n’était pas encore parti.'} Le client a été remboursé${details ? ` · « ${details} »` : ''}.`,
        link: { orderId },
      });
      await this.notifications.notify(
        { userId: o.clientId, kind: 'order.missing_refunded', title: `${o.number} remboursée`, body: `${o.total} FCFA sont sur votre portefeuille. Vous pouvez les retirer vers votre Mobile Money.`, link: { orderId, url: '#/portefeuille' } },
        tx,
      );
      return o;
    });
    this.hub.emit(orderId);
    return this.clientView(o);
  }

  /** La boutique confirme que le livreur lui a rapporté un colis non remis. */
  async confirmReturn(shopId: string, userId: string, orderId: string, ip: string | null) {
    const current = await this.shopAction(shopId, userId, orderId);
    const [d] = await this.db
      .update(deliveries)
      .set({ returnStatus: 'returned', returnedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(deliveries.orderId, current.id), eq(deliveries.returnStatus, 'pending')))
      .returning();
    if (!d) throw Errors.conflict('NO_RETURN_PENDING', 'Aucun colis n’est attendu en retour pour cette commande.');
    await this.audit.log({ actorId: userId, action: 'order.parcel_returned', targetType: 'order', targetId: orderId, ip });
    if (d.driverId) await this.notifications.notify({ userId: d.driverId, kind: 'mission.returned', title: `Retour de ${current.number} confirmé`, body: 'La boutique a bien récupéré le colis. Merci.', link: { url: '#/l' } });
    return this.shopView(current);
  }

  private async notifyShop(tx: Exec, shopId: string, n: { kind: string; title: string; body: string; link: Record<string, unknown> }) {
    const staff = await tx
      .select({ userId: shopMembers.userId })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, shopId), eq(shopMembers.status, 'active'), inArray(shopMembers.role, ['owner', 'manager', 'preparation', 'sales']), isNotNull(shopMembers.userId)));
    for (const s of staff) await this.notifications.notify({ userId: s.userId!, ...n }, tx);
  }

  /* ---------- Accès au suivi ---------- */

  /** Le client, l'équipe de la boutique, le livreur de la course et l'équipe KÓNÉCT peuvent suivre une commande. */
  async assertCanTrack(user: AuthUser, orderId: string) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw Errors.notFound('Commande');
    if (o.clientId === user.id) return o;
    if (adminRolesFor('orders.oversee').some((r) => user.roles.includes(r))) return o;
    const [d] = await this.db.select({ driverId: deliveries.driverId }).from(deliveries).where(eq(deliveries.orderId, orderId));
    if (d?.driverId === user.id) return o;
    const [m] = await this.db
      .select({ id: shopMembers.id })
      .from(shopMembers)
      .where(and(eq(shopMembers.shopId, o.shopId), eq(shopMembers.userId, user.id), eq(shopMembers.status, 'active')));
    if (m) return o;
    throw Errors.notFound('Commande');
  }
}
