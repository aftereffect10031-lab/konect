import { Body, Controller, Get, HttpCode, Inject, Injectable, MessageEvent, Module, Param, ParseUUIDPipe, Post, Query, Sse } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { concat, defer, filter, from, interval, map, merge, Observable, switchMap } from 'rxjs';
import { DB, Db } from '../../db/db.module';
import { deliveries, driverPositions, driverProfiles, driverZones, orders, shops, users, zones } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser } from '../../common/auth/decorators';
import { AppError, Errors } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { DeliveryModule } from '../delivery/delivery.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { InvoicesService } from '../invoices/invoices.service';
import { haversineKm } from '../delivery/pricing';
import { ShopsModule } from '../shops/shops.module';
import { TrustModule } from '../trust/trust.module';
import { WalletModule } from '../wallet/wallet.module';
import { LedgerService } from '../wallet/ledger.service';
import { DispatchService } from './dispatch';
import { CheckoutDto, DriverLocationDto, HandoverCodeDto, MissingReportDto, OrderListQuery, ReasonBodyDto } from './orders.dto';
import { ORDER_ACCOUNTS, OrdersService } from './orders.service';
import { TrackingHub, TrackingService } from './tracking';

/* ---------- Côté livreur ---------- */

@Injectable()
export class MissionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ordersSvc: OrdersService,
    private readonly tracking: TrackingService,
    private readonly hub: TrackingHub,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly invoices: InvoicesService,
    private readonly dispatch: DispatchService,
  ) {}

  /** Colis à rapporter à une boutique après une course annulée (colis non reçu par le client). */
  async returns(userId: string) {
    const rows = await this.db
      .select({ d: deliveries, number: orders.number, shopName: shops.name, shopPhone: shops.phone, shopAddress: shops.addressDetails, lat: shops.latitude, lng: shops.longitude })
      .from(deliveries)
      .innerJoin(orders, eq(orders.id, deliveries.orderId))
      .innerJoin(shops, eq(shops.id, orders.shopId))
      .where(and(eq(deliveries.driverId, userId), eq(deliveries.returnStatus, 'pending')))
      .orderBy(desc(deliveries.updatedAt));
    return rows.map((r) => ({ orderNumber: r.number, shop: { name: r.shopName, phone: formatBeninPhone(r.shopPhone), addressDetails: r.shopAddress, latitude: r.lat, longitude: r.lng }, since: r.d.updatedAt }));
  }

  private async verifiedDriver(userId: string) {
    const [p] = await this.db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    if (!p) throw Errors.badRequest('DRIVER_PROFILE_REQUIRED', 'Créez d’abord votre profil livreur.');
    if (!p.verifiedAt) throw new AppError(403, 'DRIVER_NOT_VERIFIED', 'Votre profil doit être vérifié avant de recevoir des courses.');
    return p;
  }

  private async view(d: typeof deliveries.$inferSelect, me: { latitude: number; longitude: number } | null) {
    const [o] = await this.db.select().from(orders).where(eq(orders.id, d.orderId));
    const [s] = await this.db.select({ shop: shops, zoneName: zones.name }).from(shops).innerJoin(zones, eq(zones.code, shops.zoneCode)).where(eq(shops.id, o.shopId));
    const assignedToMe = d.status === 'assigned' || d.status === 'picked_up' || d.status === 'delivered';
    const [client] = assignedToMe ? await this.db.select({ name: users.fullName, phone: users.phone }).from(users).where(eq(users.id, o.clientId)) : [];
    const net = o.deliveryFee - Math.floor((o.deliveryFee * (o.driverCommissionBps || (await this.ordersSvc.currentRate('driver')))) / 10_000);
    const a = o.addressSnapshot as { label?: string; details?: string; zoneCode?: string } | null;
    return {
      id: d.id,
      orderId: o.id,
      orderNumber: o.number,
      status: d.status,
      fee: d.fee,
      estimatedEarnings: net,
      distanceKm: d.distanceKm,
      toShopKm: me ? Math.round(haversineKm(me, { latitude: d.pickupLat, longitude: d.pickupLng }) * 1.3 * 10) / 10 : null,
      pickup: {
        name: s.shop.name,
        zoneName: s.zoneName,
        addressDetails: s.shop.addressDetails,
        phone: formatBeninPhone(s.shop.phone),
        latitude: d.pickupLat,
        longitude: d.pickupLng,
      },
      dropoff: {
        zoneCode: a?.zoneCode ?? null,
        // Le détail de l'adresse et le contact du client ne sont donnés qu'au livreur qui a pris la course.
        details: assignedToMe ? (a?.details ?? null) : null,
        label: assignedToMe ? (a?.label ?? null) : null,
        latitude: d.dropoffLat,
        longitude: d.dropoffLng,
        clientName: client?.name ?? null,
        clientPhone: client ? formatBeninPhone(client.phone) : null,
      },
      createdAt: d.createdAt,
      assignedAt: d.assignedAt,
      pickedUpAt: d.pickedUpAt,
    };
  }

  private async myPosition(userId: string) {
    const [p] = await this.db.select().from(driverPositions).where(eq(driverPositions.driverId, userId));
    return p ? { latitude: p.latitude, longitude: p.longitude } : null;
  }

  /** Courses à prendre dans mes zones, les plus proches d'abord quand ma position est connue. */
  async available(userId: string) {
    await this.verifiedDriver(userId);
    const myZones = (await this.db.select({ z: driverZones.zoneCode }).from(driverZones).where(eq(driverZones.driverId, userId))).map((r) => r.z);
    if (!myZones.length) return [];
    const rows = (await this.db.select().from(deliveries).where(and(eq(deliveries.status, 'searching'), inArray(deliveries.zoneCode, myZones))).orderBy(desc(deliveries.createdAt)).limit(60))
      // Une course réservée à un autre livreur (le temps de sa réponse) n'est pas montrée.
      .filter((d) => DispatchService.openTo(d, userId))
      .slice(0, 30);
    const me = await this.myPosition(userId);
    const list = await Promise.all(rows.map(async (d) => ({ ...(await this.view(d, me)), invitedUntil: d.invitedDriverId === userId ? d.invitedUntil : null })));
    return me ? list.sort((a, b) => (a.toShopKm ?? 0) - (b.toShopKm ?? 0)) : list;
  }

  async current(userId: string) {
    const [d] = await this.db.select().from(deliveries).where(and(eq(deliveries.driverId, userId), inArray(deliveries.status, ['assigned', 'picked_up'])));
    return d ? this.view(d, await this.myPosition(userId)) : null;
  }

  /** Prise de course : une seule mise à jour conditionnelle, le premier livreur gagne ; la base interdit deux courses en même temps. */
  async accept(userId: string, deliveryId: string, ip: string | null) {
    await this.verifiedDriver(userId);
    const driverRate = await this.ordersSvc.currentRate('driver');
    let taken: typeof deliveries.$inferSelect | undefined;
    try {
      taken = await this.db.transaction(async (tx) => {
        const [d] = await tx
          .update(deliveries)
          .set({ status: 'assigned', driverId: userId, assignedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(deliveries.id, deliveryId),
              eq(deliveries.status, 'searching'),
              sql`(${deliveries.invitedDriverId} is null or ${deliveries.invitedDriverId} = ${userId} or ${deliveries.invitedUntil} < now())`,
            ),
          )
          .returning();
        if (!d) {
          const [x] = await tx.select({ status: deliveries.status, invited: deliveries.invitedDriverId }).from(deliveries).where(eq(deliveries.id, deliveryId));
          if (x?.status === 'searching' && x.invited && x.invited !== userId) throw Errors.conflict('MISSION_RESERVED', 'Cette course est proposée à un autre livreur pour quelques instants.');
          return undefined;
        }
        await tx.update(deliveries).set({ invitedDriverId: null, invitedUntil: null }).where(eq(deliveries.id, d.id));
        const [o] = await tx.update(orders).set({ driverCommissionBps: driverRate, updatedAt: new Date() }).where(eq(orders.id, d.orderId)).returning();
        await this.audit.log({ actorId: userId, action: 'mission.accepted', targetType: 'order', targetId: d.orderId, ip, metadata: { deliveryId } }, tx);
        await this.notifications.notify({ userId: o.clientId, kind: 'mission.assigned', title: `Livreur trouvé pour ${o.number}`, body: 'Suivez son trajet en direct dans l’application.', link: { orderId: o.id } }, tx);
        return d;
      });
    } catch (err) {
      const pg = ((err as { cause?: unknown })?.cause ?? err) as { code?: string };
      if (pg?.code === '23505') throw Errors.conflict('DRIVER_BUSY', 'Terminez votre course en cours avant d’en prendre une autre.');
      throw err;
    }
    if (!taken) throw Errors.conflict('MISSION_TAKEN', 'Un autre livreur a pris cette course.');
    this.hub.emit(taken.orderId);
    return this.view(taken, await this.myPosition(userId));
  }

  private async mine(userId: string, deliveryId: string) {
    const [d] = await this.db.select().from(deliveries).where(and(eq(deliveries.id, deliveryId), eq(deliveries.driverId, userId)));
    if (!d) throw Errors.notFound('Course');
    return d;
  }

  /** Abandon avant retrait du colis : la course redevient disponible. */
  async release(userId: string, deliveryId: string, ip: string | null) {
    await this.mine(userId, deliveryId);
    const d = await this.db.transaction(async (tx) => {
      const [d] = await tx
        .update(deliveries)
        .set({ status: 'searching', driverId: null, assignedAt: null, triedDriverIds: sql`${deliveries.triedDriverIds} || ${JSON.stringify([userId])}::jsonb`, updatedAt: new Date() })
        .where(and(eq(deliveries.id, deliveryId), eq(deliveries.driverId, userId), eq(deliveries.status, 'assigned')))
        .returning();
      if (!d) throw Errors.conflict('ORDER_STATE_CHANGED', 'Le colis a déjà été retiré : la course ne peut plus être rendue.');
      await this.dispatch.next(tx, d.id);
      return d;
    });
    await this.audit.log({ actorId: userId, action: 'mission.released', targetType: 'order', targetId: d.orderId, ip });
    this.hub.emit(d.orderId);
  }

  async pickup(userId: string, deliveryId: string, ip: string | null) {
    await this.mine(userId, deliveryId);
    const d = await this.db.transaction(async (tx) => {
      const [d] = await tx
        .update(deliveries)
        .set({ status: 'picked_up', pickedUpAt: new Date(), updatedAt: new Date() })
        .where(and(eq(deliveries.id, deliveryId), eq(deliveries.driverId, userId), eq(deliveries.status, 'assigned')))
        .returning();
      if (!d) throw Errors.conflict('ORDER_STATE_CHANGED', 'Cette course a changé d’état. Rafraîchissez.');
      const [o] = await tx.update(orders).set({ status: 'in_delivery', updatedAt: new Date() }).where(and(eq(orders.id, d.orderId), eq(orders.status, 'ready'))).returning();
      if (!o) throw Errors.conflict('ORDER_STATE_CHANGED', 'La commande n’est plus prête.');
      await this.audit.log({ actorId: userId, action: 'mission.picked_up', targetType: 'order', targetId: d.orderId, ip }, tx);
      await this.notifications.notify({ userId: o.clientId, kind: 'order.in_delivery', title: `${o.number} est en route`, body: `Préparez votre code de remise : ${o.handoverCode}.`, link: { orderId: o.id } }, tx);
      return d;
    });
    this.hub.emit(d.orderId);
    return this.view(d, await this.myPosition(userId));
  }

  /** Remise au client : le livreur saisit le code du client ; l'argent est réparti. */
  async deliver(userId: string, deliveryId: string, code: string, ip: string | null, via: 'code' | 'qr' = 'code') {
    const current = await this.mine(userId, deliveryId);
    if (current.status !== 'picked_up') throw Errors.conflict('ORDER_STATE_CHANGED', 'Retirez d’abord le colis à la boutique.');
    const [order] = await this.db.select().from(orders).where(eq(orders.id, current.orderId));
    await this.ordersSvc.checkCode(order, code);
    await this.db.transaction(async (tx) => {
      const [d] = await tx
        .update(deliveries)
        .set({ status: 'delivered', deliveredAt: new Date(), updatedAt: new Date() })
        .where(and(eq(deliveries.id, deliveryId), eq(deliveries.status, 'picked_up')))
        .returning();
      if (!d) throw Errors.conflict('ORDER_STATE_CHANGED', 'Cette course est déjà close.');
      const [o] = await tx.update(orders).set({ status: 'delivered', completedAt: new Date(), updatedAt: new Date() }).where(and(eq(orders.id, d.orderId), eq(orders.status, 'in_delivery'))).returning();
      await this.ordersSvc.settle(tx, o, userId);
      await this.invoices.enqueueSale(tx, o);
      await this.audit.log({ actorId: userId, action: 'mission.delivered', targetType: 'order', targetId: o.id, ip, metadata: { via } }, tx);
      await this.notifications.notify({ userId: o.clientId, kind: 'order.delivered', title: `${o.number} livrée`, body: 'Merci pour votre commande.', link: { orderId: o.id } }, tx);
    });
    this.hub.emit(current.orderId);
    this.invoices.kick();
    return { delivered: true };
  }

  async location(userId: string, dto: DriverLocationDto) {
    const orderId = await this.tracking.recordPosition(userId, dto);
    if (orderId) this.hub.emit(orderId);
    return { recorded: true, activeOrderId: orderId };
  }

  async earnings(userId: string) {
    const balance = -(await this.ledger.rawBalance(ORDER_ACCOUNTS.driver(userId)));
    const done = await this.db
      .select({ id: deliveries.id, fee: deliveries.fee, distanceKm: deliveries.distanceKm, deliveredAt: deliveries.deliveredAt, number: orders.number })
      .from(deliveries)
      .innerJoin(orders, eq(orders.id, deliveries.orderId))
      .where(and(eq(deliveries.driverId, userId), eq(deliveries.status, 'delivered'), isNotNull(deliveries.deliveredAt)))
      .orderBy(desc(deliveries.deliveredAt))
      .limit(50);
    return { balance, currency: 'XOF', deliveries: done, count: done.length };
  }
}

/* ---------- Contrôleurs ---------- */

@ApiTags('Commandes')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly svc: OrdersService,
    private readonly tracking: TrackingService,
    private readonly hub: TrackingHub,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Commander le panier : une commande par boutique, payée depuis le portefeuille' })
  checkout(@CurrentUser() u: AuthUser, @Body() dto: CheckoutDto, @ClientIp() ip: string | null) {
    return this.svc.checkout(u, dto, ip);
  }

  @Get()
  @ApiOperation({ summary: 'Mes commandes, les plus récentes d’abord' })
  mine(@CurrentUser() u: AuthUser, @Query() q: OrderListQuery) {
    return this.svc.mine(u.id, q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Détail d’une de mes commandes, avec le code de remise et la fiche de la boutique' })
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getForClient(u.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Annuler tant que la boutique n’a pas accepté ; remboursement immédiat' })
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.svc.cancel(u.id, id, ip);
  }

  @Post(':id/missing')
  @HttpCode(200)
  @ApiOperation({ summary: 'Colis non reçu (code ni QR validés, délai passé) : remboursement immédiat sur le portefeuille' })
  missing(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MissingReportDto, @ClientIp() ip: string | null) {
    return this.svc.reportMissing(u, id, dto.details, ip);
  }

  @Get(':id/tracking')
  @ApiOperation({ summary: 'Position du livreur, trajet, distance et temps restants' })
  async track(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.svc.assertCanTrack(u, id);
    return this.tracking.snapshot(id);
  }

  @Sse(':id/tracking/stream')
  @SkipThrottle()
  @ApiOperation({ summary: 'Suivi en direct (Server-Sent Events) : un message à chaque position ou changement d’état' })
  async stream(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<Observable<MessageEvent>> {
    await this.svc.assertCanTrack(u, id);
    const snap = () => defer(() => from(this.tracking.snapshot(id))).pipe(map((data) => ({ type: 'tracking', data }) as MessageEvent));
    const updates = this.hub.events.pipe(
      filter((e) => e.orderId === id),
      switchMap(() => snap()),
    );
    const heartbeat = interval(25_000).pipe(map(() => ({ type: 'ping', data: { at: new Date() } }) as MessageEvent));
    return concat(snap(), merge(updates, heartbeat));
  }
}

@ApiTags('Boutiques')
@ApiBearerAuth()
@Controller('shops/:shopId')
export class ShopOrdersController {
  constructor(private readonly svc: OrdersService) {}

  @Get('orders')
  @ApiOperation({ summary: 'Commandes reçues par la boutique' })
  list(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Query() q: OrderListQuery) {
    return this.svc.shopOrders(shopId, u.id, q);
  }

  @Get('orders/:orderId')
  @ApiOperation({ summary: 'Détail d’une commande reçue' })
  get(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.svc.shopOrderDetail(shopId, u.id, orderId);
  }

  @Post('orders/:orderId/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accepter la commande et commencer la préparation' })
  accept(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @ClientIp() ip: string | null) {
    return this.svc.accept(shopId, u.id, orderId, ip);
  }

  @Post('orders/:orderId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Refuser la commande ; le client est remboursé et le stock rendu' })
  reject(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @Body() dto: ReasonBodyDto, @ClientIp() ip: string | null) {
    return this.svc.reject(shopId, u.id, orderId, dto.reason, ip);
  }

  @Post('orders/:orderId/ready')
  @HttpCode(200)
  @ApiOperation({ summary: 'Commande prête : course proposée aux livreurs, ou client prévenu pour le retrait' })
  ready(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @ClientIp() ip: string | null) {
    return this.svc.ready(shopId, u.id, orderId, ip);
  }

  @Post('orders/:orderId/collect')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retrait en boutique : saisir le code du client' })
  collect(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @Body() dto: HandoverCodeDto, @ClientIp() ip: string | null) {
    return this.svc.collect(shopId, u.id, orderId, dto.code, ip, dto.via);
  }

  @Post('orders/:orderId/returned')
  @HttpCode(200)
  @ApiOperation({ summary: 'Le livreur a rapporté le colis d’une course annulée' })
  returned(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @ClientIp() ip: string | null) {
    return this.svc.confirmReturn(shopId, u.id, orderId, ip);
  }

  @Get('balance')
  @ApiOperation({ summary: 'Montant dû à la boutique pour les commandes remises' })
  balance(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    return this.svc.shopBalance(shopId, u.id);
  }
}

@ApiTags('Livreur')
@ApiBearerAuth()
@Controller('driver')
export class MissionsController {
  constructor(
    private readonly svc: MissionsService,
    private readonly dispatch: DispatchService,
  ) {}

  @Get('missions/available')
  @ApiOperation({ summary: 'Courses à prendre dans mes zones' })
  available(@CurrentUser() u: AuthUser) {
    return this.svc.available(u.id);
  }

  @Get('missions/current')
  @ApiOperation({ summary: 'Ma course en cours, avec le contact du client' })
  current(@CurrentUser() u: AuthUser) {
    return this.svc.current(u.id);
  }

  @Post('missions/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Prendre une course ; le premier livreur l’obtient' })
  accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.svc.accept(u.id, id, ip);
  }

  @Post('missions/:id/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Décliner une course qui m’est proposée : elle passe au livreur suivant' })
  decline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.dispatch.decline(u.id, id);
  }

  @Post('missions/:id/release')
  @HttpCode(204)
  @ApiOperation({ summary: 'Rendre une course avant d’avoir retiré le colis' })
  async release(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    await this.svc.release(u.id, id, ip);
  }

  @Post('missions/:id/pickup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Colis retiré à la boutique' })
  pickup(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.svc.pickup(u.id, id, ip);
  }

  @Post('missions/:id/deliver')
  @HttpCode(200)
  @ApiOperation({ summary: 'Colis remis : saisir le code du client' })
  deliver(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HandoverCodeDto, @ClientIp() ip: string | null) {
    return this.svc.deliver(u.id, id, dto.code, ip, dto.via);
  }

  @Get('returns')
  @ApiOperation({ summary: 'Colis à rapporter aux boutiques (courses annulées colis en main)' })
  returns(@CurrentUser() u: AuthUser) {
    return this.svc.returns(u.id);
  }

  @Post('location')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({ summary: 'Envoyer ma position (toutes les 5 à 10 secondes pendant une course)' })
  location(@CurrentUser() u: AuthUser, @Body() dto: DriverLocationDto) {
    return this.svc.location(u.id, dto);
  }

  @Get('earnings')
  @ApiOperation({ summary: 'Mes gains : solde dû et dernières courses livrées' })
  earnings(@CurrentUser() u: AuthUser) {
    return this.svc.earnings(u.id);
  }
}

@Module({
  imports: [DeliveryModule, ShopsModule, WalletModule, TrustModule, InvoicesModule],
  controllers: [OrdersController, ShopOrdersController, MissionsController],
  providers: [OrdersService, MissionsService, TrackingService, TrackingHub, DispatchService],
  exports: [OrdersService, TrackingService],
})
export class OrdersModule {}

