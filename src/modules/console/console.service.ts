import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import {
  auditLogs,
  claims,
  deliveries,
  driverProfiles,
  driverZones,
  invoices,
  ledgerEntries,
  orderItems,
  orders,
  products,
  sessionMfa,
  shops,
  staffMfa,
  userRoles,
  users,
  verificationDocuments,
  zones,
} from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth/decorators';
import { STAFF_MFA_KEY } from '../../common/auth/auth.guard';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { AppError, Errors, requireReason } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { SettingsService } from '../../common/settings.service';
import { newTotpSecret, otpauthUrl, verifyTotp } from '../../common/totp';
import { pageLimit } from '../../common/util';
import { STATUS_LABELS } from '../orders/orders.service';
import { TrustService } from '../trust/trust.service';
import { AdminOrdersQuery, DriversQuery, ProductsQuery, ReportQuery } from './console.dto';

/** Une double vérification vaut pour la session pendant 12 heures. */
const MFA_SESSION_HOURS = 12;
const DOC_LABELS: Record<string, string> = {
  identity: 'Pièce d’identité',
  driving_licence: 'Permis de conduire',
  vehicle_registration: 'Carte grise',
  insurance: 'Assurance',
  manager_id: 'Pièce du gérant',
  trade_register: 'Registre du commerce',
  address_proof: 'Justificatif d’adresse',
};

const isStaff = (u: AuthUser) => u.roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));

@Injectable()
export class ConsoleService {
  /** Essais de code manqués par personne : 5 erreurs bloquent 15 minutes. */
  private readonly failures = new Map<string, { n: number; until: number }>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly trust: TrustService,
  ) {}

  /* ---------- Double vérification de l'équipe ---------- */

  async mfaStatus(user: AuthUser) {
    const [row] = await this.db.select().from(staffMfa).where(eq(staffMfa.userId, user.id));
    const policy = (await this.settings.get<{ required?: boolean }>(STAFF_MFA_KEY)) ?? {};
    const [session] = user.familyId
      ? await this.db
          .select({ expiresAt: sessionMfa.expiresAt })
          .from(sessionMfa)
          .where(and(eq(sessionMfa.familyId, user.familyId), eq(sessionMfa.userId, user.id), sql`${sessionMfa.expiresAt} > now()`))
      : [];
    return {
      staff: isStaff(user),
      enrolled: Boolean(row?.enabledAt),
      enabledAt: row?.enabledAt ?? null,
      required: Boolean(policy.required),
      sessionVerified: Boolean(session),
      sessionExpiresAt: session?.expiresAt ?? null,
    };
  }

  async mfaSetup(user: AuthUser) {
    if (!isStaff(user)) throw Errors.forbidden('Réservé à l’équipe KÓNÉCT.');
    const [row] = await this.db.select().from(staffMfa).where(eq(staffMfa.userId, user.id));
    if (row?.enabledAt) throw Errors.conflict('MFA_ALREADY_ENABLED', 'La double vérification est déjà active. Demandez à un administrateur de la réinitialiser pour changer de téléphone.');
    const secret = newTotpSecret();
    const sealed = this.settings.seal(secret, `mfa:${user.id}`);
    await this.db
      .insert(staffMfa)
      .values({ userId: user.id, secret: sealed })
      .onConflictDoUpdate({ target: staffMfa.userId, set: { secret: sealed, lastStep: 0 } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email || formatBeninPhone(user.phone) || user.id) };
  }

  private guardAttempts(userId: string) {
    const f = this.failures.get(userId);
    if (f && f.n >= 5 && f.until > Date.now()) throw Errors.tooMany('MFA_LOCKED', 'Trop de codes faux : réessayez dans 15 minutes.');
  }

  private async check(user: AuthUser, code: string, requireEnabled: boolean) {
    this.guardAttempts(user.id);
    const [row] = await this.db.select().from(staffMfa).where(eq(staffMfa.userId, user.id));
    if (!row || (requireEnabled && !row.enabledAt)) throw Errors.badRequest('MFA_NOT_SET_UP', 'Activez d’abord la double vérification.');
    const step = verifyTotp(this.settings.open(row.secret, `mfa:${user.id}`), code, row.lastStep);
    if (step === null) {
      const f = this.failures.get(user.id) ?? { n: 0, until: 0 };
      f.n = f.until < Date.now() ? 1 : f.n + 1;
      f.until = Date.now() + 15 * 60_000;
      this.failures.set(user.id, f);
      await this.audit.log({ actorId: user.id, action: 'mfa.failed', targetType: 'user', targetId: user.id });
      throw Errors.badRequest('MFA_CODE_INVALID', 'Code incorrect. Entrez le code affiché maintenant dans votre application.');
    }
    this.failures.delete(user.id);
    return { row, step };
  }

  private async markSession(user: AuthUser, exec: Db | Parameters<Parameters<Db['transaction']>[0]>[0]) {
    if (!user.familyId) throw new AppError(401, 'TOKEN_INVALID', 'Reconnectez-vous pour faire la double vérification.');
    const expiresAt = new Date(Date.now() + MFA_SESSION_HOURS * 3600_000);
    await exec
      .insert(sessionMfa)
      .values({ familyId: user.familyId, userId: user.id, expiresAt })
      .onConflictDoUpdate({ target: sessionMfa.familyId, set: { verifiedAt: new Date(), expiresAt } });
    return expiresAt;
  }

  async mfaEnable(user: AuthUser, code: string, ip: string | null) {
    const { step } = await this.check(user, code, false);
    const expiresAt = await this.db.transaction(async (tx) => {
      await tx.update(staffMfa).set({ enabledAt: new Date(), lastStep: step }).where(eq(staffMfa.userId, user.id));
      await this.audit.log({ actorId: user.id, action: 'mfa.enabled', targetType: 'user', targetId: user.id, ip }, tx);
      return this.markSession(user, tx);
    });
    return { enabled: true, sessionExpiresAt: expiresAt };
  }

  async mfaVerify(user: AuthUser, code: string, ip: string | null) {
    const { step } = await this.check(user, code, true);
    const expiresAt = await this.db.transaction(async (tx) => {
      await tx.update(staffMfa).set({ lastStep: step }).where(eq(staffMfa.userId, user.id));
      await this.audit.log({ actorId: user.id, action: 'mfa.verified', targetType: 'user', targetId: user.id, ip }, tx);
      return this.markSession(user, tx);
    });
    return { verified: true, sessionExpiresAt: expiresAt };
  }

  /** Un administrateur réinitialise la double vérification d'un membre (téléphone perdu) ; ses sessions vérifiées tombent. */
  async mfaReset(target: string, actor: AuthUser, rawReason: string, ip: string | null) {
    const reason = requireReason(rawReason);
    await this.db.transaction(async (tx) => {
      await tx.delete(staffMfa).where(eq(staffMfa.userId, target));
      await tx.delete(sessionMfa).where(eq(sessionMfa.userId, target));
      await this.audit.log({ actorId: actor.id, action: 'mfa.reset', targetType: 'user', targetId: target, reason, ip }, tx);
    });
    return { reset: true };
  }

  async securityPolicy() {
    const p = (await this.settings.get<{ required?: boolean }>(STAFF_MFA_KEY)) ?? {};
    const [{ enrolled, staff }] = (
      await this.db.execute<{ enrolled: string; staff: string }>(sql`
        select (select count(*) from staff_mfa where enabled_at is not null)::text as enrolled,
               (select count(distinct user_id) from user_roles where role in (${sql.join(
                 STAFF_ROLES.map((r) => sql`${r}`),
                 sql`, `,
               )}))::text as staff`)
    ).rows;
    return { required: Boolean(p.required), staffCount: Number(staff), enrolledCount: Number(enrolled) };
  }

  async setSecurityPolicy(required: boolean, actor: AuthUser, rawReason: string, ip: string | null) {
    const reason = requireReason(rawReason);
    if (required) {
      const [me] = await this.db.select({ enabledAt: staffMfa.enabledAt }).from(staffMfa).where(eq(staffMfa.userId, actor.id));
      if (!me?.enabledAt) throw Errors.conflict('MFA_SELF_REQUIRED', 'Activez d’abord votre propre double vérification.');
    }
    await this.db.transaction(async (tx) => {
      await this.settings.set(STAFF_MFA_KEY, { required }, actor.id, tx);
      await this.audit.log({ actorId: actor.id, action: 'settings.security_updated', targetType: 'settings', targetId: STAFF_MFA_KEY, reason, ip, metadata: { required } }, tx);
    });
    return this.securityPolicy();
  }

  async team() {
    const rows = await this.db
      .select({ id: users.id, name: users.fullName, phone: users.phone, email: users.email, status: users.status, role: userRoles.role, mfa: staffMfa.enabledAt })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(staffMfa, eq(staffMfa.userId, users.id))
      .where(inArray(userRoles.role, [...STAFF_ROLES]))
      .orderBy(users.fullName);
    const byUser = new Map<string, { id: string; name: string | null; phone: string | null; email: string | null; status: string; roles: string[]; mfaEnabledAt: Date | null }>();
    for (const r of rows) {
      const u = byUser.get(r.id) ?? { id: r.id, name: r.name, phone: formatBeninPhone(r.phone), email: r.email, status: r.status, roles: [] as string[], mfaEnabledAt: r.mfa };
      u.roles.push(r.role);
      byUser.set(r.id, u);
    }
    return [...byUser.values()];
  }

  /* ---------- Rapports ---------- */

  private range(q: ReportQuery) {
    const to = q.to ? new Date(q.to) : new Date();
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw Errors.badRequest('RANGE_INVALID', 'Période invalide.');
    return { from, to };
  }

  /** Chiffres de la période : ventes, commissions perçues, remboursements, versements, inscriptions. */
  async summary(q: ReportQuery) {
    const { from, to } = this.range(q);
    const [r] = (
      await this.db.execute<Record<string, string>>(sql`
      with done as (
        select * from orders where status in ('delivered', 'collected') and completed_at >= ${from} and completed_at < ${to}
      )
      select
        (select count(*) from done)::text as completed,
        (select coalesce(sum(total), 0) from done)::text as gmv,
        (select coalesce(sum(items_total), 0) from done)::text as items,
        (select coalesce(sum(delivery_fee), 0) from done)::text as delivery_fees,
        (select coalesce(sum(floor(items_total * shop_commission_bps / 10000.0)), 0) from done)::text as shop_commission,
        (select coalesce(sum(floor(delivery_fee * driver_commission_bps / 10000.0)), 0) from done where fulfillment = 'delivery')::text as driver_commission,
        (select count(*) from orders where created_at >= ${from} and created_at < ${to})::text as placed,
        (select count(*) from orders where status = 'rejected' and updated_at >= ${from} and updated_at < ${to})::text as rejected,
        (select count(*) from orders where missing_reported_at >= ${from} and missing_reported_at < ${to})::text as missing,
        (select coalesce(sum(total), 0) from orders where missing_reported_at >= ${from} and missing_reported_at < ${to})::text as missing_refunded,
        (select coalesce(sum(refund_amount), 0) from claims where status = 'refunded' and decided_at >= ${from} and decided_at < ${to})::text as claims_refunded,
        (select coalesce(sum(refund_amount), 0) from claims where status = 'refunded' and charged_to = 'platform' and decided_at >= ${from} and decided_at < ${to})::text as claims_platform_cost,
        (select coalesce(sum(amount), 0) from payouts where status in ('sent', 'paid_manually') and completed_at >= ${from} and completed_at < ${to})::text as payouts_paid,
        (select count(*) from payouts where status = 'requested')::text as payouts_waiting,
        (select count(*) from claims where status in ('open', 'answered'))::text as claims_open,
        (select count(*) from verification_documents where status = 'pending')::text as documents_pending,
        (select count(*) from invoices where status in ('failed', 'needs_review'))::text as invoices_attention,
        (select count(*) from users where created_at >= ${from} and created_at < ${to})::text as new_users,
        (select count(*) from shops where created_at >= ${from} and created_at < ${to})::text as new_shops`)
    ).rows;
    const n = (k: string) => Number(r[k] ?? 0);
    return {
      from,
      to,
      orders: { placed: n('placed'), completed: n('completed'), rejected: n('rejected'), missing: n('missing') },
      sales: { gmv: n('gmv'), items: n('items'), deliveryFees: n('delivery_fees'), averageBasket: n('completed') ? Math.round(n('gmv') / n('completed')) : 0 },
      commissions: { shop: n('shop_commission'), driver: n('driver_commission'), total: n('shop_commission') + n('driver_commission') },
      refunds: { missing: n('missing_refunded'), claims: n('claims_refunded'), platformCost: n('claims_platform_cost') },
      payouts: { paid: n('payouts_paid'), waiting: n('payouts_waiting') },
      todo: { claimsOpen: n('claims_open'), documentsPending: n('documents_pending'), payoutsWaiting: n('payouts_waiting'), invoicesAttention: n('invoices_attention') },
      growth: { newUsers: n('new_users'), newShops: n('new_shops') },
    };
  }

  /** Commissions perçues par jour, par mois ou par boutique, à partir des commandes remises (même arrondi que le règlement). */
  async commissions(q: ReportQuery) {
    const { from, to } = this.range(q);
    const group = q.group ?? 'day';
    if (group === 'shop') {
      const rows = await this.db.execute<Record<string, string>>(sql`
        select s.id, s.name, count(*)::text as orders, sum(o.items_total)::text as items,
          sum(floor(o.items_total * o.shop_commission_bps / 10000.0))::text as shop_commission,
          sum(case when o.fulfillment = 'delivery' then floor(o.delivery_fee * o.driver_commission_bps / 10000.0) else 0 end)::text as driver_commission
        from orders o join shops s on s.id = o.shop_id
        where o.status in ('delivered', 'collected') and o.completed_at >= ${from} and o.completed_at < ${to}
        group by s.id, s.name order by sum(floor(o.items_total * o.shop_commission_bps / 10000.0)) desc limit 200`);
      return {
        from,
        to,
        group,
        rows: rows.rows.map((r) => ({
          key: r.id,
          label: r.name,
          orders: +r.orders,
          items: +r.items,
          shopCommission: +r.shop_commission,
          driverCommission: +r.driver_commission,
          total: +r.shop_commission + +r.driver_commission,
        })),
      };
    }
    const unit = group === 'month' ? 'month' : 'day';
    const rows = await this.db.execute<Record<string, string>>(sql`
      select to_char(date_trunc(${unit}, o.completed_at at time zone 'Africa/Porto-Novo'), ${unit === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD'}) as k,
        count(*)::text as orders, sum(o.items_total)::text as items,
        sum(floor(o.items_total * o.shop_commission_bps / 10000.0))::text as shop_commission,
        sum(case when o.fulfillment = 'delivery' then floor(o.delivery_fee * o.driver_commission_bps / 10000.0) else 0 end)::text as driver_commission
      from orders o
      where o.status in ('delivered', 'collected') and o.completed_at >= ${from} and o.completed_at < ${to}
      group by 1 order by 1`);
    return {
      from,
      to,
      group,
      rows: rows.rows.map((r) => ({
        key: r.k,
        label: r.k,
        orders: +r.orders,
        items: +r.items,
        shopCommission: +r.shop_commission,
        driverCommission: +r.driver_commission,
        total: +r.shop_commission + +r.driver_commission,
      })),
    };
  }

  /* ---------- Commandes ---------- */

  async orders(q: AdminOrdersQuery) {
    const term = q.q?.trim();
    const digits = term?.replace(/\D/g, '');
    const rows = await this.db
      .select({ o: orders, shopName: shops.name, clientName: users.fullName, clientPhone: users.phone })
      .from(orders)
      .innerJoin(shops, eq(shops.id, orders.shopId))
      .innerJoin(users, eq(users.id, orders.clientId))
      .where(
        and(
          q.status === 'missing' ? sql`${orders.missingReportedAt} is not null` : q.status ? eq(orders.status, q.status) : undefined,
          term ? or(ilike(orders.number, `%${term}%`), ilike(shops.name, `%${term}%`), digits && digits.length >= 4 ? ilike(users.phone, `%${digits.slice(-8)}%`) : undefined) : undefined,
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ o, shopName, clientName, clientPhone }) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      statusLabel: STATUS_LABELS[o.status],
      fulfillment: o.fulfillment,
      total: o.total,
      itemsTotal: o.itemsTotal,
      deliveryFee: o.deliveryFee,
      shopName,
      client: { name: clientName, phone: formatBeninPhone(clientPhone) },
      missingReportedAt: o.missingReportedAt,
      createdAt: o.createdAt,
      completedAt: o.completedAt,
    }));
  }

  async order(id: string) {
    const [row] = await this.db
      .select({ o: orders, shop: shops, clientName: users.fullName, clientPhone: users.phone })
      .from(orders)
      .innerJoin(shops, eq(shops.id, orders.shopId))
      .innerJoin(users, eq(users.id, orders.clientId))
      .where(eq(orders.id, id));
    if (!row) throw Errors.notFound('Commande');
    const { o } = row;
    const [items, [d], inv, [claim], entries, trail] = await Promise.all([
      this.db.select().from(orderItems).where(eq(orderItems.orderId, id)),
      this.db.select().from(deliveries).where(eq(deliveries.orderId, id)),
      this.db.select().from(invoices).where(eq(invoices.orderId, id)).orderBy(invoices.createdAt),
      this.db.select().from(claims).where(eq(claims.orderId, id)),
      this.db.select().from(ledgerEntries).where(eq(ledgerEntries.reference, id)).orderBy(ledgerEntries.createdAt),
      this.db.select().from(auditLogs).where(eq(auditLogs.targetId, id)).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);
    let driver = null;
    if (d?.driverId) {
      const [dr] = await this.db.select({ name: users.fullName, phone: users.phone }).from(users).where(eq(users.id, d.driverId));
      driver = { id: d.driverId, name: dr?.name, phone: dr ? formatBeninPhone(dr.phone) : null };
    }
    return {
      id: o.id,
      number: o.number,
      status: o.status,
      statusLabel: STATUS_LABELS[o.status],
      fulfillment: o.fulfillment,
      itemsTotal: o.itemsTotal,
      deliveryFee: o.deliveryFee,
      total: o.total,
      shopCommission: Math.floor((o.itemsTotal * o.shopCommissionBps) / 10_000),
      driverCommission: o.fulfillment === 'delivery' ? Math.floor((o.deliveryFee * o.driverCommissionBps) / 10_000) : 0,
      closedReason: o.closedReason,
      missingReportedAt: o.missingReportedAt,
      missingStage: o.missingStage,
      codeAttempts: o.codeAttempts,
      createdAt: o.createdAt,
      acceptedAt: o.acceptedAt,
      readyAt: o.readyAt,
      completedAt: o.completedAt,
      shop: { id: row.shop.id, name: row.shop.name, phone: formatBeninPhone(row.shop.phone) },
      client: { id: o.clientId, name: row.clientName, phone: formatBeninPhone(row.clientPhone) },
      items: items.map((i) => ({ name: i.name, variantLabel: i.variantLabel, quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
      delivery: d
        ? {
            status: d.status,
            distanceKm: d.distanceKm,
            fee: d.fee,
            driver,
            assignedAt: d.assignedAt,
            pickedUpAt: d.pickedUpAt,
            deliveredAt: d.deliveredAt,
            returnStatus: d.returnStatus,
            returnedAt: d.returnedAt,
          }
        : null,
      invoices: inv.map((i) => ({ id: i.id, number: i.number, kind: i.kind, type: i.type, status: i.status, total: i.total, error: i.error, issuedAt: i.issuedAt })),
      claim: claim ? { id: claim.id, number: claim.number, status: claim.status, reason: claim.reason, refundAmount: claim.refundAmount } : null,
      ledger: entries.map((e) => ({ kind: e.kind, memo: e.memo, createdAt: e.createdAt })),
      audit: trail.map((a) => ({ action: a.action, actorId: a.actorId, reason: a.reason, metadata: a.metadata, createdAt: a.createdAt })),
    };
  }

  /* ---------- Livreurs ---------- */

  async drivers(q: DriversQuery) {
    const term = q.q?.trim();
    const rows = await this.db
      .select({ p: driverProfiles, name: users.fullName, phone: users.phone, status: users.status, zoneName: zones.name, createdAt: users.createdAt })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .innerJoin(zones, eq(zones.code, driverProfiles.homeZoneCode))
      .where(
        and(
          q.state === 'pending' ? sql`${driverProfiles.verifiedAt} is null` : q.state === 'verified' ? sql`${driverProfiles.verifiedAt} is not null` : undefined,
          term ? or(ilike(users.fullName, `%${term}%`), ilike(users.phone, `%${term.replace(/\D/g, '').slice(-8) || term}%`), ilike(driverProfiles.plate, `%${term}%`)) : undefined,
        ),
      )
      .orderBy(sql`${driverProfiles.verifiedAt} is not null`, desc(driverProfiles.createdAt))
      .limit(pageLimit(q.limit));
    const ids = rows.map((r) => r.p.userId);
    const [docs, trust] = await Promise.all([
      ids.length
        ? this.db
            .select({ subjectId: verificationDocuments.subjectId, status: verificationDocuments.status, n: sql<string>`count(*)` })
            .from(verificationDocuments)
            .where(and(eq(verificationDocuments.subjectType, 'driver'), inArray(verificationDocuments.subjectId, ids)))
            .groupBy(verificationDocuments.subjectId, verificationDocuments.status)
        : [],
      this.trust.forDrivers(ids),
    ]);
    return rows.map((r) => {
      const mine = docs.filter((d) => d.subjectId === r.p.userId);
      const count = (s: string) => Number(mine.find((d) => d.status === s)?.n ?? 0);
      return {
        id: r.p.userId,
        name: r.name,
        phone: formatBeninPhone(r.phone),
        status: r.status,
        verified: Boolean(r.p.verifiedAt),
        verifiedAt: r.p.verifiedAt,
        vehicleType: r.p.vehicleType,
        plate: r.p.plate,
        homeZone: r.zoneName,
        documents: { pending: count('pending'), approved: count('approved'), rejected: count('rejected') },
        trust: trust.get(r.p.userId) ?? null,
        createdAt: r.p.createdAt,
      };
    });
  }

  async driver(userId: string) {
    const [r] = await this.db
      .select({ p: driverProfiles, name: users.fullName, phone: users.phone, status: users.status, suspendedReason: users.suspendedReason, createdAt: users.createdAt })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .where(eq(driverProfiles.userId, userId));
    if (!r) throw Errors.notFound('Livreur');
    const [docs, zonesRows, recent, trust, [stats]] = await Promise.all([
      this.db
        .select()
        .from(verificationDocuments)
        .where(and(eq(verificationDocuments.subjectType, 'driver'), eq(verificationDocuments.subjectId, userId)))
        .orderBy(desc(verificationDocuments.createdAt)),
      this.db.select({ code: zones.code, name: zones.name }).from(driverZones).innerJoin(zones, eq(zones.code, driverZones.zoneCode)).where(eq(driverZones.driverId, userId)),
      this.db
        .select({ number: orders.number, status: deliveries.status, fee: deliveries.fee, deliveredAt: deliveries.deliveredAt, returnStatus: deliveries.returnStatus, createdAt: deliveries.createdAt })
        .from(deliveries)
        .innerJoin(orders, eq(orders.id, deliveries.orderId))
        .where(eq(deliveries.driverId, userId))
        .orderBy(desc(deliveries.createdAt))
        .limit(15),
      this.trust.driver(userId),
      this.db
        .select({ delivered: sql<string>`count(*) filter (where ${deliveries.status} = 'delivered')`, returns: sql<string>`count(*) filter (where ${deliveries.returnStatus} = 'pending')` })
        .from(deliveries)
        .where(eq(deliveries.driverId, userId)),
    ]);
    return {
      id: userId,
      name: r.name,
      phone: formatBeninPhone(r.phone),
      status: r.status,
      suspendedReason: r.suspendedReason,
      verified: Boolean(r.p.verifiedAt),
      verifiedAt: r.p.verifiedAt,
      vehicleType: r.p.vehicleType,
      plate: r.p.plate,
      payout: { method: r.p.payoutMethod, number: formatBeninPhone(r.p.payoutNumber) },
      zones: zonesRows,
      documents: docs.map((d) => ({
        id: d.id,
        docType: d.docType,
        docLabel: DOC_LABELS[d.docType] ?? d.docType,
        status: d.status,
        reason: d.reason,
        fileUrl: `/v1/files/${d.fileId}`,
        submittedAt: d.createdAt,
        reviewedAt: d.reviewedAt,
      })),
      trust,
      deliveries: { delivered: Number(stats?.delivered ?? 0), returnsPending: Number(stats?.returns ?? 0), recent },
      createdAt: r.createdAt,
    };
  }

  /* ---------- Produits ---------- */

  async products(q: ProductsQuery) {
    const term = q.q?.trim();
    const rows = await this.db
      .select({ p: products, shopName: shops.name, shopSlug: shops.slug })
      .from(products)
      .innerJoin(shops, eq(shops.id, products.shopId))
      .where(and(q.status ? eq(products.status, q.status) : undefined, term ? or(ilike(products.name, `%${term}%`), ilike(shops.name, `%${term}%`)) : undefined))
      .orderBy(desc(products.createdAt))
      .limit(pageLimit(q.limit));
    return rows.map(({ p, shopName, shopSlug }) => ({ id: p.id, name: p.name, price: p.price, status: p.status, removedReason: p.removedReason, shopName, shopSlug, createdAt: p.createdAt }));
  }
}
