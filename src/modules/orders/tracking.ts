import { Inject, Injectable } from '@nestjs/common';
import { asc, desc, eq } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { DB, Db } from '../../db/db.module';
import { deliveries, deliveryTrack, driverPositions, driverProfiles, orders, users } from '../../db/schema';
import { formatBeninPhone } from '../../common/phone';
import { DeliveryService } from '../delivery/delivery.module';
import { haversineKm } from '../delivery/pricing';
import { TrustService } from '../trust/trust.service';

/**
 * Diffusion des mises à jour d'une commande (position du livreur, changement d'état) aux écrans abonnés.
 * En mémoire : suffisant pour un seul serveur ; à plusieurs serveurs, il faudra un relais (Redis) — voir README.
 */
@Injectable()
export class TrackingHub {
  readonly events = new Subject<{ orderId: string }>();

  emit(orderId: string) {
    this.events.next({ orderId });
  }
}

@Injectable()
export class TrackingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly delivery: DeliveryService,
    private readonly trust: TrustService,
  ) {}

  /**
   * Où en est la course : position du livreur, trajet parcouru, distance et temps restants.
   * Avant le retrait du colis, le temps restant compte le trajet jusqu'à la boutique puis jusqu'au client.
   */
  async snapshot(orderId: string) {
    const [order] = await this.db.select().from(orders).where(eq(orders.id, orderId));
    if (!order) return null;
    const [d] = await this.db.select().from(deliveries).where(eq(deliveries.orderId, orderId));
    const base = { orderId, orderStatus: order.status, fulfillment: order.fulfillment, updatedAt: new Date() };
    if (!d) return { ...base, delivery: null };

    const tariff = await this.delivery.currentTariff();
    const delays = await this.delivery.delays();
    const roadFactor = tariff?.roadFactor ?? 1.3;
    const pickup = { latitude: d.pickupLat, longitude: d.pickupLng };
    const dropoff = { latitude: d.dropoffLat, longitude: d.dropoffLng };

    let driver = null;
    let position: { latitude: number; longitude: number; heading: number | null; recordedAt: Date; ageSeconds: number } | null = null;
    let track: { latitude: number; longitude: number; recordedAt: Date }[] = [];
    if (d.driverId) {
      const [info] = await this.db
        .select({ name: users.fullName, phone: users.phone, vehicleType: driverProfiles.vehicleType, plate: driverProfiles.plate })
        .from(users)
        .leftJoin(driverProfiles, eq(driverProfiles.userId, users.id))
        .where(eq(users.id, d.driverId));
      const t = await this.trust.driver(d.driverId);
      driver = { name: info?.name ?? 'Livreur', phone: info ? formatBeninPhone(info.phone) : null, vehicleType: info?.vehicleType ?? null, plate: info?.plate ?? null, rating: t.rating, trust: { score: t.score, label: t.label, level: t.level } };
      const [pos] = await this.db.select().from(driverPositions).where(eq(driverPositions.driverId, d.driverId));
      if (pos) {
        position = { latitude: pos.latitude, longitude: pos.longitude, heading: pos.heading, recordedAt: pos.recordedAt, ageSeconds: Math.round((Date.now() - pos.recordedAt.getTime()) / 1000) };
      }
      track = await this.db
        .select({ latitude: deliveryTrack.latitude, longitude: deliveryTrack.longitude, recordedAt: deliveryTrack.recordedAt })
        .from(deliveryTrack)
        .where(eq(deliveryTrack.deliveryId, d.id))
        .orderBy(asc(deliveryTrack.recordedAt))
        .limit(500);
    }

    const minutesFor = (km: number) => Math.max(1, Math.ceil((km / delays.averageSpeedKmh) * 60));
    let phase: 'searching_driver' | 'to_shop' | 'to_client' | 'done' = 'searching_driver';
    let remainingKm: number | null = null;
    if (d.status === 'assigned') {
      phase = 'to_shop';
      remainingKm = (position ? haversineKm(position, pickup) * roadFactor : 0) + d.distanceKm;
    } else if (d.status === 'picked_up') {
      phase = 'to_client';
      remainingKm = position ? haversineKm(position, dropoff) * roadFactor : d.distanceKm;
    } else if (d.status === 'delivered' || d.status === 'cancelled') {
      phase = 'done';
      remainingKm = 0;
    } else {
      remainingKm = d.distanceKm;
    }
    const remainingMinutes = phase === 'done' ? 0 : minutesFor(remainingKm ?? d.distanceKm);
    return {
      ...base,
      delivery: {
        id: d.id,
        status: d.status,
        phase,
        pickup,
        dropoff,
        distanceKm: d.distanceKm,
        remainingKm: remainingKm === null ? null : Math.round(remainingKm * 10) / 10,
        remainingMinutes,
        estimatedArrival: phase === 'done' ? d.deliveredAt : new Date(Date.now() + remainingMinutes * 60_000),
        assignedAt: d.assignedAt,
        pickedUpAt: d.pickedUpAt,
        deliveredAt: d.deliveredAt,
      },
      driver,
      position,
      track,
    };
  }

  /** Enregistre la position et, pendant une course, un point de trajet (au plus un toutes les 10 secondes). */
  async recordPosition(driverId: string, p: { latitude: number; longitude: number; heading?: number; speedKmh?: number; accuracyM?: number }) {
    const now = new Date();
    const values = { latitude: p.latitude, longitude: p.longitude, heading: p.heading ?? null, speedKmh: p.speedKmh ?? null, accuracyM: p.accuracyM ?? null, recordedAt: now };
    await this.db.insert(driverPositions).values({ driverId, ...values }).onConflictDoUpdate({ target: driverPositions.driverId, set: values });
    const [active] = await this.db
      .select({ id: deliveries.id, orderId: deliveries.orderId, status: deliveries.status })
      .from(deliveries)
      .where(eq(deliveries.driverId, driverId))
      .orderBy(desc(deliveries.assignedAt))
      .limit(1);
    if (!active || !['assigned', 'picked_up'].includes(active.status)) return null;
    const [last] = await this.db.select({ at: deliveryTrack.recordedAt }).from(deliveryTrack).where(eq(deliveryTrack.deliveryId, active.id)).orderBy(desc(deliveryTrack.recordedAt)).limit(1);
    if (!last || now.getTime() - last.at.getTime() >= 10_000) {
      await this.db.insert(deliveryTrack).values({ deliveryId: active.id, latitude: p.latitude, longitude: p.longitude, recordedAt: now });
    }
    return active.orderId;
  }
}
