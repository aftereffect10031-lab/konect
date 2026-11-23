import { Body, Controller, HttpCode, Inject, Injectable, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, desc, eq, lte } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { addresses, deliveryTariffs, shops } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser } from '../../common/auth/decorators';
import { AppError, Errors, requireReason } from '../../common/errors';
import { SettingsService } from '../../common/settings.service';
import { CreateTariffDto, DelaysDto, QuoteDto } from './delivery.dto';
import { DEFAULT_DELAYS, Delays, quote, SUGGESTED_TARIFF } from './pricing';

export const DELAYS_KEY = 'delivery.delays';

@Injectable()
export class DeliveryService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async currentTariff() {
    const [row] = await this.db
      .select()
      .from(deliveryTariffs)
      .where(lte(deliveryTariffs.effectiveFrom, new Date()))
      .orderBy(desc(deliveryTariffs.effectiveFrom), desc(deliveryTariffs.createdAt))
      .limit(1);
    return row ?? null;
  }

  async delays(): Promise<Delays> {
    return { ...DEFAULT_DELAYS, ...((await this.settings.get<Partial<Delays>>(DELAYS_KEY)) ?? {}) };
  }

  async quoteFor(userId: string, dto: QuoteDto) {
    const [shop] = await this.db.select().from(shops).where(and(eq(shops.id, dto.shopId), eq(shops.status, 'active')));
    if (!shop) throw Errors.notFound('Boutique');
    if (shop.latitude == null || shop.longitude == null) {
      throw Errors.badRequest('SHOP_LOCATION_MISSING', 'Cette boutique n’a pas encore placé son point de retrait sur la carte.');
    }
    const [address] = await this.db.select().from(addresses).where(and(eq(addresses.id, dto.addressId), eq(addresses.userId, userId)));
    if (!address) throw Errors.notFound('Adresse');
    if (address.latitude == null || address.longitude == null) {
      throw Errors.badRequest('ADDRESS_LOCATION_REQUIRED', 'Placez cette adresse sur la carte pour calculer la livraison.');
    }
    const tariff = await this.currentTariff();
    if (!tariff) throw new AppError(503, 'DELIVERY_TARIFF_NOT_SET', 'Le tarif de livraison n’est pas encore fixé.');
    const delays = await this.delays();
    const q = quote({ latitude: shop.latitude, longitude: shop.longitude }, { latitude: address.latitude, longitude: address.longitude }, tariff, delays);
    if (!q) {
      throw Errors.badRequest('OUT_OF_DELIVERY_RANGE', `Cette adresse est trop loin de la boutique : ${tariff.maxDistanceKm} km au plus.`, {
        maxDistanceKm: tariff.maxDistanceKm,
      });
    }
    return {
      shop: { id: shop.id, name: shop.name },
      address: { id: address.id, label: address.label },
      distanceKm: Math.round(q.roadKm * 10) / 10,
      fee: q.fee,
      currency: 'XOF',
      estimatedMinutes: q.minutes,
      tariffId: tariff.id,
    };
  }

  /* ---------- Console ---------- */

  async tariffs() {
    const history = await this.db.select().from(deliveryTariffs).orderBy(desc(deliveryTariffs.effectiveFrom), desc(deliveryTariffs.createdAt));
    const now = new Date();
    return { current: history.find((t) => t.effectiveFrom <= now) ?? null, history, suggested: SUGGESTED_TARIFF };
  }

  async addTariff(dto: CreateTariffDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    if (dto.maxFee < dto.minFee) throw Errors.badRequest('TARIFF_INVALID', 'Le plafond doit être supérieur ou égal au plancher.');
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    if (effectiveFrom.getTime() < Date.now() - 60_000) {
      throw Errors.badRequest('EFFECTIVE_DATE_IN_PAST', 'Un tarif ne peut pas prendre effet dans le passé.');
    }
    const { reason: _r, effectiveFrom: _e, ...values } = dto;
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(deliveryTariffs).values({ ...values, effectiveFrom, reason, createdBy: actor.id }).returning();
      await this.audit.log({ actorId: actor.id, action: 'delivery.tariff_added', targetType: 'delivery_tariff', targetId: row.id, reason, ip, metadata: { ...values } }, tx);
      return row;
    });
  }

  async setDelays(dto: DelaysDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    const { reason: _r, ...given } = dto;
    const before = await this.delays();
    const values = { ...before, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) } as Delays;
    await this.db.transaction(async (tx) => {
      await this.settings.set(DELAYS_KEY, values, actor.id, tx);
      await this.audit.log({ actorId: actor.id, action: 'settings.delays_updated', targetType: 'settings', targetId: DELAYS_KEY, reason, ip, metadata: { before, after: values } }, tx);
    });
    return this.delays();
  }
}

@ApiTags('Livraison')
@ApiBearerAuth()
@Controller('delivery')
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Post('quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'Prix et durée estimée d’une livraison, selon la distance entre la boutique et mon adresse' })
  quote(@CurrentUser() user: AuthUser, @Body() dto: QuoteDto) {
    return this.delivery.quoteFor(user.id, dto);
  }
}

@Module({ controllers: [DeliveryController], providers: [DeliveryService], exports: [DeliveryService] })
export class DeliveryModule {}
