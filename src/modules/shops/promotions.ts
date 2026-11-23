/** Calcul pur du prix affiché et payé, promotions comprises. Testé à part. */

export interface PromoLike {
  id: string;
  productId: string | null;
  label: string;
  kind: 'percent' | 'price' | string;
  percentOff: number | null;
  promoPrice: number | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
}

export interface PricedProduct {
  /** Prix payé maintenant */
  price: number;
  /** Prix habituel de la boutique */
  regularPrice: number;
  /** Prix barré affiché : prix habituel pendant une promotion, sinon le prix barré saisi par la boutique */
  compareAtPrice: number | null;
  discountPercent: number | null;
  promotion: { id: string; label: string; endsAt: Date } | null;
}

export function isRunning(p: PromoLike, now: Date): boolean {
  return p.status === 'active' && p.startsAt <= now && now < p.endsAt;
}

export function promoPriceOf(regular: number, p: PromoLike): number {
  if (p.kind === 'price') return Math.min(regular, p.promoPrice ?? regular);
  // Remise en pourcentage arrondie au franc inférieur, jamais sous 1 FCFA.
  return Math.max(1, Math.floor((regular * (100 - (p.percentOff ?? 0))) / 100));
}

/** Retient l'offre la plus avantageuse pour le client parmi celles en cours (produit ou boutique entière). */
export function priceProduct(product: { id: string; price: number; compareAtPrice: number | null }, promos: PromoLike[], now = new Date()): PricedProduct {
  const running = promos.filter((p) => isRunning(p, now) && (p.productId === null || p.productId === product.id));
  let best: { promo: PromoLike; price: number } | null = null;
  for (const promo of running) {
    const price = promoPriceOf(product.price, promo);
    if (price < product.price && (!best || price < best.price)) best = { promo, price };
  }
  if (!best) {
    const pct = product.compareAtPrice && product.compareAtPrice > product.price ? Math.round((1 - product.price / product.compareAtPrice) * 100) : null;
    return { price: product.price, regularPrice: product.price, compareAtPrice: product.compareAtPrice, discountPercent: pct, promotion: null };
  }
  const reference = Math.max(product.price, product.compareAtPrice ?? 0);
  return {
    price: best.price,
    regularPrice: product.price,
    compareAtPrice: reference,
    discountPercent: Math.round((1 - best.price / reference) * 100),
    promotion: { id: best.promo.id, label: best.promo.label, endsAt: best.promo.endsAt },
  };
}
