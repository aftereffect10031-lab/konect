import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { ShopRole, shopMembers, shops } from '../../db/schema';
import { ShopPermission, shopCan } from '../../common/auth/permissions';
import { AppError, Errors } from '../../common/errors';

export type ShopRow = typeof shops.$inferSelect;

/** Actions encore possibles sur une boutique suspendue : consulter, et déposer des documents pour régulariser. */
const ALLOWED_WHEN_SUSPENDED: ShopPermission[] = ['shop.read', 'members.read', 'products.read', 'documents.manage', 'orders.read', 'orders.manage'];

@Injectable()
export class ShopAccessService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Vérifie que l'utilisateur est employé actif de la boutique et que son rôle donne la permission.
   * Une boutique inconnue et une boutique dont on n'est pas membre répondent pareil (404), pour ne rien révéler.
   */
  async require(shopId: string, userId: string, permission: ShopPermission): Promise<{ shop: ShopRow; role: ShopRole }> {
    const [row] = await this.db
      .select({ shop: shops, role: shopMembers.role })
      .from(shops)
      .innerJoin(shopMembers, and(eq(shopMembers.shopId, shops.id), eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')))
      .where(eq(shops.id, shopId))
      .limit(1);
    if (!row) throw Errors.notFound('Boutique');
    const role = row.role as ShopRole;
    if (!shopCan(role, permission)) throw Errors.forbidden('Votre rôle dans cette boutique ne permet pas cette action.');
    if (row.shop.status === 'suspended' && !ALLOWED_WHEN_SUSPENDED.includes(permission)) {
      throw new AppError(403, 'SHOP_SUSPENDED', 'Cette boutique est suspendue.', { reason: row.shop.suspendedReason });
    }
    return { shop: row.shop, role };
  }
}
