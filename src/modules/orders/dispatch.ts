import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db, Exec } from '../../db/db.module';
import { deliveries, driverPositions, driverProfiles, driverZones, shops, users, orders } from '../../db/schema';
import { NotificationsService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { DeliveryService } from '../delivery/delivery.module';
import { haversineKm } from '../delivery/pricing';

/** Un livreur compte comme « en ligne » si sa position est arrivée depuis moins de 10 minutes. */
const ONLINE_MINUTES = 10;

/**
 * Attribution des courses, un livreur à la fois :
 * la course est d'abord proposée au livreur en ligne le plus proche de la boutique, seul, pendant le délai réglé
 * (« réponse du livreur », 3 minutes par défaut). S'il refuse ou ne répond pas, elle passe au suivant ;
 * quand il n'y a plus personne à inviter (ou aucun livreur en ligne), elle est proposée à tous les livreurs de la zone.
 */
@Injectable()
export class DispatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Dispatch');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly delivery: DeliveryService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (this.env.DISPATCH_INTERVAL_MS > 0) {
      this.timer = setInterval(() => void this.advanceExpired().catch((e) => this.logger.error(`Invitations des livreurs : ${(e as Error).message}`)), this.env.DISPATCH_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Invite le livreur suivant, ou propose la course à tous. À appeler dans la transaction qui met la course en recherche. */
  async next(tx: Exec, deliveryId: string) {
    const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId)).for('update');
    if (!d || d.status !== 'searching') return;
    const tried = new Set(d.triedDriverIds ?? []);
    const candidates = await tx
      .select({ id: driverPositions.driverId, latitude: driverPositions.latitude, longitude: driverPositions.longitude })
      .from(driverPositions)
      .innerJoin(driverProfiles, and(eq(driverProfiles.userId, driverPositions.driverId), isNotNull(driverProfiles.verifiedAt)))
      .innerJoin(driverZones, and(eq(driverZones.driverId, driverPositions.driverId), eq(driverZones.zoneCode, d.zoneCode)))
      .innerJoin(users, and(eq(users.id, driverPositions.driverId), eq(users.status, 'active')))
      .where(
        and(
          sql`${driverPositions.recordedAt} > now() - make_interval(mins => ${ONLINE_MINUTES})`,
          sql`not exists (select 1 from deliveries x where x.driver_id = ${driverPositions.driverId} and x.status in ('assigned', 'picked_up'))`,
        ),
      );
    const pickup = { latitude: d.pickupLat, longitude: d.pickupLng };
    const best = candidates
      .filter((c) => !tried.has(c.id))
      .map((c) => ({ ...c, km: haversineKm(c, pickup) }))
      .sort((a, b) => a.km - b.km)[0];
    const [o] = await tx.select({ id: orders.id, deliveryFee: orders.deliveryFee, shopName: shops.name }).from(orders).innerJoin(shops, eq(shops.id, orders.shopId)).where(eq(orders.id, d.orderId));
    if (best) {
      const { driverInvitationSeconds } = await this.delivery.delays();
      await tx
        .update(deliveries)
        .set({ invitedDriverId: best.id, invitedUntil: new Date(Date.now() + driverInvitationSeconds * 1000), triedDriverIds: [...tried, best.id], updatedAt: new Date() })
        .where(eq(deliveries.id, d.id));
      const minutes = Math.max(1, Math.round(driverInvitationSeconds / 60));
      await this.notifications.notify(
        {
          userId: best.id,
          kind: 'mission.invited',
          title: 'Course pour vous',
          body: `${o.shopName}, à ${Math.round(best.km * 10) / 10} km : ${d.distanceKm} km de course, ${o.deliveryFee} FCFA. Vous avez ${minutes} min pour l’accepter.`,
          link: { orderId: o.id, url: '#/l' },
        },
        tx,
      );
      return;
    }
    // Plus personne à inviter : la course est proposée à tous les livreurs vérifiés de la zone.
    await tx.update(deliveries).set({ invitedDriverId: null, invitedUntil: null, broadcastAt: new Date(), updatedAt: new Date() }).where(eq(deliveries.id, d.id));
    const drivers = await tx
      .select({ id: driverProfiles.userId })
      .from(driverProfiles)
      .innerJoin(driverZones, and(eq(driverZones.driverId, driverProfiles.userId), eq(driverZones.zoneCode, d.zoneCode)))
      .innerJoin(users, and(eq(users.id, driverProfiles.userId), eq(users.status, 'active')))
      .where(isNotNull(driverProfiles.verifiedAt))
      .limit(200);
    for (const x of drivers) {
      if (tried.has(x.id)) continue;
      await this.notifications.notify(
        { userId: x.id, kind: 'mission.available', title: 'Nouvelle course', body: `${o.shopName} → ${d.distanceKm} km, ${o.deliveryFee} FCFA.`, link: { orderId: o.id, url: '#/l' } },
        tx,
      );
    }
  }

  /** Invitations arrivées au bout de leur délai : la course passe au livreur suivant. */
  async advanceExpired(): Promise<number> {
    const rows = await this.db
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(and(eq(deliveries.status, 'searching'), isNotNull(deliveries.invitedDriverId), lt(deliveries.invitedUntil, new Date())))
      .limit(50);
    for (const r of rows) await this.db.transaction((tx) => this.next(tx, r.id)).catch((e) => this.logger.warn(`Course ${r.id} : ${(e as Error).message}`));
    return rows.length;
  }

  /** Le livreur invité décline : la course passe tout de suite au suivant. */
  async decline(driverId: string, deliveryId: string) {
    await this.db.transaction(async (tx) => {
      const [d] = await tx.select().from(deliveries).where(eq(deliveries.id, deliveryId)).for('update');
      if (!d || d.status !== 'searching' || d.invitedDriverId !== driverId) throw Errors.conflict('NOT_INVITED', 'Cette course ne vous est plus proposée.');
      await this.next(tx, deliveryId);
    });
    return { declined: true };
  }

  /** Livreurs encore à inviter pour une liste de courses (utile aux vues). */
  static openTo(d: typeof deliveries.$inferSelect, driverId: string): boolean {
    if (!d.invitedDriverId) return true;
    if (d.invitedDriverId === driverId) return true;
    return Boolean(d.invitedUntil && d.invitedUntil.getTime() < Date.now());
  }
}
