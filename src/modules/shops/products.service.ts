import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import { categories, productImages, products, productVariants } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { FilesService, UploadedFileLike } from '../../common/files.service';
import { decodeCursor, discountPercent, encodeCursor, likePattern, pageLimit } from '../../common/util';
import { CreateProductDto, ProductListQuery, UpdateProductDto, VariantDto } from './shops.dto';
import { ShopAccessService } from './shop-access.service';
import { MerchandisingService } from './merchandising';
import { priceProduct } from './promotions';

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGES_PER_PRODUCT = 8;

export const fileUrl = (fileId: string) => `/v1/files/${fileId}`;

/*
 * Dans les sous-requêtes SQL ci-dessous, les colonnes externes sont écrites « "products"."id" » en toutes lettres :
 * sans jointure, Drizzle n'écrit pas le nom de table, et « id » désignerait alors la table de la sous-requête.
 */

type ProductRow = typeof products.$inferSelect;

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: ShopAccessService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly merch: MerchandisingService,
  ) {}

  private async activeCategoryOrFail(code: string) {
    const [cat] = await this.db.select({ active: categories.active }).from(categories).where(eq(categories.code, code));
    if (!cat?.active) throw Errors.badRequest('CATEGORY_INVALID', 'Catégorie inconnue ou fermée.');
  }

  private checkPrices(price: number, compareAt: number | null | undefined) {
    if (compareAt != null && compareAt <= price) {
      throw Errors.badRequest('COMPARE_PRICE_INVALID', 'Le prix barré doit être supérieur au prix de vente.');
    }
  }

  private checkVariantLabels(variants: VariantDto[]) {
    const labels = variants.map((v) => v.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) throw Errors.badRequest('VARIANT_DUPLICATE', 'Deux déclinaisons portent le même nom.');
  }

  async list(shopId: string, userId: string, q: ProductListQuery) {
    await this.access.require(shopId, userId, 'products.read');
    const limit = pageLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db
      .select({
        product: products,
        stock: sql<number>`coalesce((select sum(v.stock) from product_variants v where v.product_id = "products"."id"), 0)::int`,
        imageId: sql<string | null>`(select i.file_id from product_images i where i.product_id = "products"."id" order by i.position, i.id limit 1)`,
      })
      .from(products)
      .where(
        and(
          eq(products.shopId, shopId),
          q.status ? eq(products.status, q.status) : notInArray(products.status, ['removed', 'archived']),
          q.q ? ilike(products.name, likePattern(q.q)) : undefined,
          cursor ? or(lt(products.createdAt, new Date(cursor.t)), and(eq(products.createdAt, new Date(cursor.t)), lt(products.id, cursor.id))) : undefined,
        ),
      )
      .orderBy(desc(products.createdAt), desc(products.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const promos = await this.merch.activePromotions([shopId]);
    return {
      items: items.map((r) => {
        // Prix vu par les clients en ce moment, promotions comprises : la boutique voit la même étiquette qu'eux.
        const priced = priceProduct(r.product, promos);
        return {
          ...this.summary(r.product),
          stock: r.stock,
          imageUrl: r.imageId ? fileUrl(r.imageId) : null,
          sale: priced.promotion || priced.discountPercent ? { price: priced.price, discountPercent: priced.discountPercent, promotion: priced.promotion } : null,
        };
      }),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.product.createdAt.toISOString(), id: last.product.id }) : null,
    };
  }

  async create(shopId: string, userId: string, dto: CreateProductDto, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    await this.activeCategoryOrFail(dto.categoryCode);
    await this.merch.assertCategoryOfShop(shopId, dto.shopCategoryId);
    this.checkPrices(dto.price, dto.compareAtPrice);
    const variants: VariantDto[] = dto.variants ?? [{ label: 'Standard', stock: dto.stock ?? 0 }];
    this.checkVariantLabels(variants);

    const id = await this.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(products)
        .values({
          shopId,
          categoryCode: dto.categoryCode,
          shopCategoryId: dto.shopCategoryId ?? null,
          name: dto.name.trim(),
          description: dto.description?.trim() ?? '',
          price: dto.price,
          compareAtPrice: dto.compareAtPrice ?? null,
          weightGrams: dto.weightGrams ?? null,
          fragile: dto.fragile ?? false,
          taxGroup: dto.taxGroup ?? null,
          status: dto.status ?? 'active',
        })
        .returning({ id: products.id });
      await tx.insert(productVariants).values(variants.map((v, i) => ({ productId: p.id, label: v.label.trim(), sku: v.sku ?? null, stock: v.stock, position: i })));
      await this.audit.log({ actorId: userId, action: 'product.created', targetType: 'product', targetId: p.id, ip, metadata: { shopId } }, tx);
      return p.id;
    });
    return this.detail(id);
  }

  async get(shopId: string, userId: string, productId: string) {
    await this.access.require(shopId, userId, 'products.read');
    await this.productInShopOrFail(shopId, productId);
    return this.detail(productId);
  }

  async update(shopId: string, userId: string, productId: string, dto: UpdateProductDto, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const current = await this.productInShopOrFail(shopId, productId);
    if (current.status === 'removed') throw Errors.forbidden('Ce produit a été retiré par la modération et ne peut plus être modifié.');
    if (dto.categoryCode) await this.activeCategoryOrFail(dto.categoryCode);
    await this.merch.assertCategoryOfShop(shopId, dto.shopCategoryId);
    const price = dto.price ?? current.price;
    const compareAt = dto.compareAtPrice !== undefined ? dto.compareAtPrice : current.compareAtPrice;
    this.checkPrices(price, compareAt);
    if (dto.variants) this.checkVariantLabels(dto.variants);

    await this.db.transaction(async (tx) => {
      const changes = {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.categoryCode !== undefined && { categoryCode: dto.categoryCode }),
        ...(dto.shopCategoryId !== undefined && { shopCategoryId: dto.shopCategoryId }),
        ...(dto.description !== undefined && { description: dto.description.trim() }),
        ...(dto.price !== undefined && { price: dto.price }),
        ...(dto.compareAtPrice !== undefined && { compareAtPrice: dto.compareAtPrice }),
        ...(dto.weightGrams !== undefined && { weightGrams: dto.weightGrams }),
        ...(dto.fragile !== undefined && { fragile: dto.fragile }),
        ...(dto.taxGroup !== undefined && { taxGroup: dto.taxGroup }),
        ...(dto.status !== undefined && { status: dto.status }),
      };
      await tx.update(products).set({ ...changes, updatedAt: new Date() }).where(eq(products.id, productId));
      if (dto.variants) await this.replaceVariants(tx, productId, dto.variants);
      const metadata: Record<string, unknown> = { fields: [...Object.keys(changes), ...(dto.variants ? ['variants'] : [])] };
      if (dto.price !== undefined && dto.price !== current.price) Object.assign(metadata, { priceFrom: current.price, priceTo: dto.price });
      await this.audit.log({ actorId: userId, action: 'product.updated', targetType: 'product', targetId: productId, ip, metadata }, tx);
    });
    return this.detail(productId);
  }

  /** Remplace la liste des déclinaisons : met à jour celles qui ont un id, crée les nouvelles, supprime les absentes. */
  private async replaceVariants(tx: Exec, productId: string, variants: VariantDto[]) {
    const existing = await tx.select({ id: productVariants.id }).from(productVariants).where(eq(productVariants.productId, productId));
    const existingIds = new Set(existing.map((v) => v.id));
    for (const v of variants) {
      if (v.id && !existingIds.has(v.id)) throw Errors.badRequest('VARIANT_UNKNOWN', 'Une déclinaison envoyée n’appartient pas à ce produit.');
    }
    const keep = variants.filter((v) => v.id).map((v) => v.id!);
    const toDelete = [...existingIds].filter((id) => !keep.includes(id));
    if (toDelete.length) await tx.delete(productVariants).where(inArray(productVariants.id, toDelete));
    for (const [i, v] of variants.entries()) {
      const values = { label: v.label.trim(), sku: v.sku ?? null, stock: v.stock, position: i };
      if (v.id) await tx.update(productVariants).set(values).where(eq(productVariants.id, v.id));
      else await tx.insert(productVariants).values({ productId, ...values });
    }
  }

  /** Archive le produit : il disparaît de la boutique et du catalogue mais reste lisible pour l'historique. */
  async archive(shopId: string, userId: string, productId: string, ip: string | null) {
    await this.access.require(shopId, userId, 'products.write');
    const current = await this.productInShopOrFail(shopId, productId);
    if (current.status === 'removed') throw Errors.forbidden('Ce produit a été retiré par la modération.');
    await this.db.transaction(async (tx) => {
      await tx.update(products).set({ status: 'archived', updatedAt: new Date() }).where(eq(products.id, productId));
      await this.audit.log({ actorId: userId, action: 'product.archived', targetType: 'product', targetId: productId, ip }, tx);
    });
  }

  async addImage(shopId: string, userId: string, productId: string, file: UploadedFileLike | undefined) {
    await this.access.require(shopId, userId, 'products.write');
    await this.productInShopOrFail(shopId, productId);
    const [{ n }] = await this.db.select({ n: count() }).from(productImages).where(eq(productImages.productId, productId));
    if (n >= MAX_IMAGES_PER_PRODUCT) throw Errors.conflict('IMAGE_LIMIT', `${MAX_IMAGES_PER_PRODUCT} photos au plus par produit.`);
    const image = await this.db.transaction(async (tx) => {
      const stored = await this.files.store(file, { ownerUserId: userId, visibility: 'public', prefix: 'products', allowed: IMAGE_MIME_TYPES }, tx);
      const [row] = await tx.insert(productImages).values({ productId, fileId: stored.id, position: n }).returning();
      return row;
    });
    return { id: image.id, url: fileUrl(image.fileId), position: image.position };
  }

  async removeImage(shopId: string, userId: string, productId: string, imageId: string) {
    await this.access.require(shopId, userId, 'products.write');
    await this.productInShopOrFail(shopId, productId);
    const removed = await this.db
      .delete(productImages)
      .where(and(eq(productImages.id, imageId), eq(productImages.productId, productId)))
      .returning({ id: productImages.id });
    if (!removed.length) throw Errors.notFound('Photo');
  }

  private async productInShopOrFail(shopId: string, productId: string): Promise<ProductRow> {
    const [p] = await this.db.select().from(products).where(and(eq(products.id, productId), eq(products.shopId, shopId)));
    if (!p) throw Errors.notFound('Produit');
    return p;
  }

  private summary(p: ProductRow) {
    return {
      id: p.id,
      name: p.name,
      categoryCode: p.categoryCode,
      shopCategoryId: p.shopCategoryId,
      price: p.price,
      compareAtPrice: p.compareAtPrice,
      discountPercent: discountPercent(p.price, p.compareAtPrice),
      status: p.status,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  async detail(productId: string) {
    const [p] = await this.db.select().from(products).where(eq(products.id, productId));
    const variants = await this.db
      .select({ id: productVariants.id, label: productVariants.label, sku: productVariants.sku, stock: productVariants.stock })
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(asc(productVariants.position));
    const images = await this.db
      .select({ id: productImages.id, fileId: productImages.fileId, position: productImages.position })
      .from(productImages)
      .where(eq(productImages.productId, productId))
      .orderBy(asc(productImages.position), asc(productImages.id));
    return {
      ...this.summary(p),
      shopId: p.shopId,
      description: p.description,
      weightGrams: p.weightGrams,
      fragile: p.fragile,
      taxGroup: p.taxGroup,
      removedReason: p.status === 'removed' ? p.removedReason : null,
      stock: variants.reduce((s, v) => s + v.stock, 0),
      variants,
      images: images.map((i) => ({ id: i.id, url: fileUrl(i.fileId), position: i.position })),
    };
  }
}
