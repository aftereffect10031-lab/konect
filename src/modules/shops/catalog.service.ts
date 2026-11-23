import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, isNotNull, lt, or, SQL, sql } from 'drizzle-orm';
import { ENV, Env } from '../../config/env';
import { DB, Db } from '../../db/db.module';
import { categories, productImages, products, productVariants, shopCategories, shops, zones } from '../../db/schema';
import { Errors } from '../../common/errors';
import { formatBeninPhone } from '../../common/phone';
import { decodeCursor, encodeCursor, likePattern, pageLimit } from '../../common/util';
import { CatalogQuery } from './shops.dto';
import { TrustService } from '../trust/trust.service';
import { MerchandisingService } from './merchandising';
import { fileUrl } from './products.service';
import { priceProduct } from './promotions';

type ShopRow = typeof shops.$inferSelect;

/** Lien Google Maps vers une position, pour s'y rendre. */
export const mapsUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

/**
 * Catalogue public de la marketplace.
 * Un produit y figure seulement si : il est actif, sa boutique est active et ouverte à la marketplace,
 * et la boutique est vérifiée quand MARKETPLACE_REQUIRES_VERIFICATION=true (réglage par défaut).
 * Les prix tiennent compte des promotions en cours.
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly merch: MerchandisingService,
    private readonly trust: TrustService,
  ) {}

  shopVisible(): SQL {
    return and(eq(shops.status, 'active'), eq(shops.marketplaceEnabled, true), this.env.MARKETPLACE_REQUIRES_VERIFICATION ? isNotNull(shops.verifiedAt) : undefined)!;
  }

  productVisible(): SQL {
    return and(eq(products.status, 'active'), this.shopVisible())!;
  }

  private readonly stockExpr = sql<number>`coalesce((select sum(v.stock) from product_variants v where v.product_id = "products"."id"), 0)::int`;
  private readonly imageExpr = sql<string | null>`(select i.file_id from product_images i where i.product_id = "products"."id" order by i.position, i.id limit 1)`;
  private readonly onSaleExpr = sql`exists (select 1 from promotions pr where pr.shop_id = "products"."shop_id" and pr.status = 'active'
    and pr.starts_at <= now() and pr.ends_at > now() and (pr.product_id is null or pr.product_id = "products"."id"))`;

  /** Fiche publique : tout ce qu'il faut pour venir sur place ou contacter la boutique. */
  publicShop(s: ShopRow, zoneName?: string | null) {
    const located = s.latitude != null && s.longitude != null;
    return {
      id: s.id,
      slug: s.slug,
      name: s.name,
      activity: s.activity,
      description: s.description,
      hours: s.hours,
      zoneCode: s.zoneCode,
      zoneName: zoneName ?? null,
      verified: Boolean(s.verifiedAt),
      phone: formatBeninPhone(s.phone),
      addressDetails: s.addressDetails,
      location: located ? { latitude: s.latitude, longitude: s.longitude } : null,
      mapsUrl: located ? mapsUrl(s.latitude!, s.longitude!) : null,
      socials: { ...s.socials, ...(s.socials.whatsapp ? { whatsapp: `https://wa.me/${s.socials.whatsapp.replace('+', '')}` } : {}) },
      pickupEnabled: s.pickupEnabled,
      memberSince: s.createdAt,
    };
  }

  async list(q: CatalogQuery, shopId?: string) {
    const limit = pageLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        price: products.price,
        compareAtPrice: products.compareAtPrice,
        categoryCode: products.categoryCode,
        shopCategoryId: products.shopCategoryId,
        createdAt: products.createdAt,
        stock: this.stockExpr,
        imageId: this.imageExpr,
        shopId: shops.id,
        shopSlug: shops.slug,
        shopName: shops.name,
        shopZone: shops.zoneCode,
        shopVerifiedAt: shops.verifiedAt,
      })
      .from(products)
      .innerJoin(shops, eq(shops.id, products.shopId))
      .where(
        and(
          this.productVisible(),
          shopId ? eq(products.shopId, shopId) : undefined,
          q.category ? eq(products.categoryCode, q.category) : undefined,
          q.shopCategory ? eq(products.shopCategoryId, q.shopCategory) : undefined,
          q.zone ? eq(shops.zoneCode, q.zone) : undefined,
          q.q ? or(ilike(products.name, likePattern(q.q)), ilike(shops.name, likePattern(q.q))) : undefined,
          q.available === 'true' ? sql`${this.stockExpr} > 0` : undefined,
          q.onSale === 'true' ? this.onSaleExpr : undefined,
          cursor ? or(lt(products.createdAt, new Date(cursor.t)), and(eq(products.createdAt, new Date(cursor.t)), lt(products.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(sql`${products.createdAt} desc`, sql`${products.id} desc`)
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const promos = await this.merch.activePromotions([...new Set(items.map((r) => r.shopId))]);
    const last = items[items.length - 1];
    return {
      items: items.map((r) => {
        const priced = priceProduct(r, promos.filter((p) => p.shopId === r.shopId));
        return {
          id: r.id,
          name: r.name,
          ...priced,
          categoryCode: r.categoryCode,
          shopCategoryId: r.shopCategoryId,
          available: r.stock > 0,
          /** Quantité disponible, toutes déclinaisons confondues */
          stock: r.stock,
          imageUrl: r.imageId ? fileUrl(r.imageId) : null,
          shop: { slug: r.shopSlug, name: r.shopName, zoneCode: r.shopZone, verified: Boolean(r.shopVerifiedAt) },
        };
      }),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async product(productId: string) {
    const [row] = await this.db
      .select({ product: products, shop: shops, categoryName: categories.name, zoneName: zones.name, shopCategoryName: shopCategories.name })
      .from(products)
      .innerJoin(shops, eq(shops.id, products.shopId))
      .innerJoin(categories, eq(categories.code, products.categoryCode))
      .innerJoin(zones, eq(zones.code, shops.zoneCode))
      .leftJoin(shopCategories, eq(shopCategories.id, products.shopCategoryId))
      .where(and(eq(products.id, productId), this.productVisible()));
    if (!row) throw Errors.notFound('Produit');
    const variants = await this.db
      .select({ id: productVariants.id, label: productVariants.label, stock: productVariants.stock })
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(asc(productVariants.position));
    const images = await this.db
      .select({ fileId: productImages.fileId })
      .from(productImages)
      .where(eq(productImages.productId, productId))
      .orderBy(asc(productImages.position), asc(productImages.id));
    const p = row.product;
    const promos = await this.merch.activePromotions([p.shopId]);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      ...priceProduct(p, promos),
      category: { code: p.categoryCode, name: row.categoryName },
      shopCategory: p.shopCategoryId ? { id: p.shopCategoryId, name: row.shopCategoryName } : null,
      fragile: p.fragile,
      available: variants.some((v) => v.stock > 0),
      // Le client voit la quantité disponible de chaque déclinaison.
      stock: variants.reduce((a, v) => a + Math.max(0, v.stock), 0),
      variants: variants.map((v) => ({ id: v.id, label: v.label, stock: Math.max(0, v.stock), available: v.stock > 0, lowStock: v.stock > 0 && v.stock <= 3 })),
      images: images.map((i) => fileUrl(i.fileId)),
      shop: { ...this.publicShop(row.shop, row.zoneName), trust: await this.trust.shop(row.shop.id) },
    };
  }

  async shop(slug: string, q: CatalogQuery) {
    const [row] = await this.db
      .select({ shop: shops, zoneName: zones.name })
      .from(shops)
      .innerJoin(zones, eq(zones.code, shops.zoneCode))
      .where(and(eq(shops.slug, slug), this.shopVisible()));
    if (!row) throw Errors.notFound('Boutique');
    const cats = (await this.merch.categories(row.shop.id)).filter((c) => c.products > 0);
    const promos = await this.merch.activePromotions([row.shop.id]);
    const shopWide = promos.find((p) => p.productId === null);
    return {
      shop: { ...this.publicShop(row.shop, row.zoneName), trust: await this.trust.shop(row.shop.id) },
      categories: cats,
      shopWidePromotion: shopWide ? { label: shopWide.label, percentOff: shopWide.percentOff, endsAt: shopWide.endsAt } : null,
      productCount: await this.countVisible(row.shop.id, q.shopCategory),
      products: await this.list({ ...q, limit: q.limit ?? 40 }, row.shop.id),
    };
  }

  private async countVisible(shopId: string, shopCategory?: string) {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(products)
      .innerJoin(shops, eq(shops.id, products.shopId))
      .where(and(this.productVisible(), eq(products.shopId, shopId), shopCategory ? eq(products.shopCategoryId, shopCategory) : undefined));
    return r?.n ?? 0;
  }

  /** Boutique publique par identifiant interne, pour les pages de partage. */
  async shopRow(slug: string) {
    const [row] = await this.db.select().from(shops).where(and(eq(shops.slug, slug), this.shopVisible()));
    return row ?? null;
  }

  isVisible(productId: string) {
    return this.db.select({ x: sql`1` }).from(products).innerJoin(shops, eq(shops.id, products.shopId)).where(and(eq(products.id, productId), this.productVisible())).then((r) => r.length > 0);
  }
}
