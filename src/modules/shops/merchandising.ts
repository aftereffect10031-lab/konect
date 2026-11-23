import { Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, asc, count, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import { products, promotions, shopCategories } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser } from '../../common/auth/decorators';
import { Errors } from '../../common/errors';
import { CreatePromotionDto, ShopCategoryDto } from './merchandising.dto';
import { PromoLike } from './promotions';
import { ShopAccessService } from './shop-access.service';

const MAX_SHOP_CATEGORIES = 50;
const MAX_PROMOTION_DAYS = 90;

@Injectable()
export class MerchandisingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: ShopAccessService,
    private readonly audit: AuditService,
  ) {}

  /* ---------- Catégories de la boutique ---------- */

  async categories(shopId: string, exec: Exec = this.db) {
    return exec
      .select({
        id: shopCategories.id,
        name: shopCategories.name,
        position: shopCategories.position,
        products: count(products.id),
      })
      .from(shopCategories)
      .leftJoin(products, and(eq(products.shopCategoryId, shopCategories.id), eq(products.status, 'active')))
      .where(eq(shopCategories.shopId, shopId))
      .groupBy(shopCategories.id)
      .orderBy(asc(shopCategories.position), asc(shopCategories.name));
  }

  async listCategories(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'products.read');
    return this.categories(shopId);
  }

  async createCategory(shopId: string, userId: string, dto: ShopCategoryDto, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const [{ n }] = await this.db.select({ n: count() }).from(shopCategories).where(eq(shopCategories.shopId, shopId));
    if (n >= MAX_SHOP_CATEGORIES) throw Errors.conflict('CATEGORY_LIMIT', `${MAX_SHOP_CATEGORIES} catégories au plus par boutique.`);
    const [row] = await this.db
      .insert(shopCategories)
      .values({ shopId, name: dto.name.trim(), position: dto.position ?? n })
      .onConflictDoNothing()
      .returning();
    if (!row) throw Errors.conflict('CATEGORY_EXISTS', 'Cette catégorie existe déjà dans votre boutique.');
    await this.audit.log({ actorId: userId, action: 'shop.category_created', targetType: 'shop', targetId: shopId, ip, metadata: { categoryId: row.id, name: row.name } });
    return row;
  }

  async updateCategory(shopId: string, userId: string, categoryId: string, dto: ShopCategoryDto) {
    await this.access.require(shopId, userId, 'products.write');
    const [row] = await this.db
      .update(shopCategories)
      .set({ name: dto.name.trim(), ...(dto.position !== undefined && { position: dto.position }) })
      .where(and(eq(shopCategories.id, categoryId), eq(shopCategories.shopId, shopId)))
      .returning();
    if (!row) throw Errors.notFound('Catégorie');
    return row;
  }

  /** Supprimer une catégorie ne supprime pas ses produits : ils restent dans la boutique, sans catégorie. */
  async deleteCategory(shopId: string, userId: string, categoryId: string, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const removed = await this.db
      .delete(shopCategories)
      .where(and(eq(shopCategories.id, categoryId), eq(shopCategories.shopId, shopId)))
      .returning({ id: shopCategories.id, name: shopCategories.name });
    if (!removed.length) throw Errors.notFound('Catégorie');
    await this.audit.log({ actorId: userId, action: 'shop.category_deleted', targetType: 'shop', targetId: shopId, ip, metadata: removed[0] });
  }

  async assertCategoryOfShop(shopId: string, categoryId: string | null | undefined) {
    if (!categoryId) return;
    const [row] = await this.db.select({ id: shopCategories.id }).from(shopCategories).where(and(eq(shopCategories.id, categoryId), eq(shopCategories.shopId, shopId)));
    if (!row) throw Errors.badRequest('SHOP_CATEGORY_INVALID', 'Cette catégorie n’appartient pas à votre boutique.');
  }

  /* ---------- Promotions ---------- */

  /** Promotions en cours ou à venir pour un ensemble de boutiques, utilisées pour calculer les prix. */
  async activePromotions(shopIds: string[], now = new Date(), exec: Exec = this.db): Promise<(PromoLike & { shopId: string })[]> {
    if (!shopIds.length) return [];
    return exec
      .select()
      .from(promotions)
      .where(and(inArray(promotions.shopId, shopIds), eq(promotions.status, 'active'), lt(promotions.startsAt, new Date(now.getTime() + 1)), gt(promotions.endsAt, now)));
  }

  async listPromotions(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'products.read');
    const rows = await this.db
      .select({ promo: promotions, productName: products.name, productPrice: products.price })
      .from(promotions)
      .leftJoin(products, eq(products.id, promotions.productId))
      .where(eq(promotions.shopId, shopId))
      .orderBy(asc(promotions.startsAt));
    const now = new Date();
    return rows.map(({ promo, productName, productPrice }) => ({
      ...promo,
      product: promo.productId ? { id: promo.productId, name: productName, price: productPrice } : null,
      state: promo.status === 'cancelled' ? 'cancelled' : now < promo.startsAt ? 'scheduled' : now >= promo.endsAt ? 'ended' : 'running',
    }));
  }

  async createPromotion(shopId: string, userId: string, dto: CreatePromotionDto, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : new Date();
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw Errors.badRequest('PROMOTION_DATES_INVALID', 'La fin doit venir après le début.');
    if (endsAt.getTime() <= Date.now()) throw Errors.badRequest('PROMOTION_DATES_INVALID', 'Cette offre serait déjà terminée.');
    if (endsAt.getTime() - startsAt.getTime() > MAX_PROMOTION_DAYS * 86400_000) {
      throw Errors.badRequest('PROMOTION_TOO_LONG', `Une offre dure ${MAX_PROMOTION_DAYS} jours au plus.`);
    }
    if (dto.kind === 'percent' && !dto.percentOff) throw Errors.badRequest('PROMOTION_INVALID', 'Indiquez le pourcentage de remise.');
    if (dto.kind === 'price' && (!dto.productId || !dto.promoPrice)) throw Errors.badRequest('PROMOTION_INVALID', 'Un prix promotionnel vise un produit et indique un prix.');
    if (dto.productId) {
      const [p] = await this.db.select().from(products).where(and(eq(products.id, dto.productId), eq(products.shopId, shopId)));
      if (!p || p.status === 'removed' || p.status === 'archived') throw Errors.notFound('Produit');
      if (dto.kind === 'price' && dto.promoPrice! >= p.price) throw Errors.badRequest('PROMOTION_PRICE_INVALID', 'Le prix promotionnel doit être inférieur au prix habituel.');
    }
    return this.db.transaction(async (tx) => {
      // Deux offres sur le même produit (ou deux offres sur toute la boutique) ne se chevauchent pas.
      const overlapping = await tx
        .select({ id: promotions.id })
        .from(promotions)
        .where(
          and(
            eq(promotions.shopId, shopId),
            eq(promotions.status, 'active'),
            dto.productId ? eq(promotions.productId, dto.productId) : isNull(promotions.productId),
            lt(promotions.startsAt, endsAt),
            gt(promotions.endsAt, startsAt),
          ),
        )
        .for('update');
      if (overlapping.length) throw Errors.conflict('PROMOTION_OVERLAP', 'Une autre offre couvre déjà cette période.');
      const [row] = await tx
        .insert(promotions)
        .values({
          shopId,
          productId: dto.productId ?? null,
          label: dto.label.trim(),
          kind: dto.kind,
          percentOff: dto.kind === 'percent' ? dto.percentOff! : null,
          promoPrice: dto.kind === 'price' ? dto.promoPrice! : null,
          startsAt,
          endsAt,
          createdBy: userId,
        })
        .returning();
      await this.audit.log({ actorId: userId, action: 'promotion.created', targetType: 'shop', targetId: shopId, ip, metadata: { promotionId: row.id, kind: row.kind, productId: row.productId } }, tx);
      return row;
    });
  }

  async cancelPromotion(shopId: string, userId: string, promotionId: string, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const [row] = await this.db
      .update(promotions)
      .set({ status: 'cancelled' })
      .where(and(eq(promotions.id, promotionId), eq(promotions.shopId, shopId), eq(promotions.status, 'active')))
      .returning();
    if (!row) throw Errors.notFound('Offre');
    await this.audit.log({ actorId: userId, action: 'promotion.cancelled', targetType: 'shop', targetId: shopId, ip, metadata: { promotionId } });
    return row;
  }
}

@ApiTags('Boutiques')
@ApiBearerAuth()
@Controller('shops/:shopId')
export class MerchandisingController {
  constructor(private readonly svc: MerchandisingService) {}

  @Get('categories')
  @ApiOperation({ summary: 'Catégories créées par la boutique, avec le nombre de produits actifs' })
  categories(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    return this.svc.listCategories(shopId, u.id);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Créer une catégorie propre à la boutique' })
  createCategory(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: ShopCategoryDto, @ClientIp() ip: string | null) {
    return this.svc.createCategory(shopId, u.id, dto, ip);
  }

  @Patch('categories/:categoryId')
  @ApiOperation({ summary: 'Renommer ou déplacer une catégorie' })
  updateCategory(
    @CurrentUser() u: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body() dto: ShopCategoryDto,
  ) {
    return this.svc.updateCategory(shopId, u.id, categoryId, dto);
  }

  @Delete('categories/:categoryId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Supprimer une catégorie ; ses produits restent en vente' })
  async deleteCategory(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('categoryId', ParseUUIDPipe) categoryId: string, @ClientIp() ip: string | null) {
    await this.svc.deleteCategory(shopId, u.id, categoryId, ip);
  }

  @Get('promotions')
  @ApiOperation({ summary: 'Offres de la boutique : en cours, programmées, terminées, annulées' })
  promotions(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    return this.svc.listPromotions(shopId, u.id);
  }

  @Post('promotions')
  @ApiOperation({ summary: 'Créer une offre limitée dans le temps : remise en % ou prix promotionnel' })
  createPromotion(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: CreatePromotionDto, @ClientIp() ip: string | null) {
    return this.svc.createPromotion(shopId, u.id, dto, ip);
  }

  @Post('promotions/:promotionId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Arrêter une offre avant sa fin' })
  cancelPromotion(@CurrentUser() u: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('promotionId', ParseUUIDPipe) promotionId: string, @ClientIp() ip: string | null) {
    return this.svc.cancelPromotion(shopId, u.id, promotionId, ip);
  }
}

