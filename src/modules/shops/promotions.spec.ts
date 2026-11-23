import { priceProduct, PromoLike } from './promotions';

const now = new Date('2026-11-27T12:00:00Z');
const promo = (o: Partial<PromoLike>): PromoLike => ({
  id: 'p',
  productId: null,
  label: 'Offre',
  kind: 'percent',
  percentOff: 10,
  promoPrice: null,
  startsAt: new Date('2026-11-27T00:00:00Z'),
  endsAt: new Date('2026-11-28T00:00:00Z'),
  status: 'active',
  ...o,
});
const product = { id: 'x', price: 4000, compareAtPrice: null };

describe('prix avec promotions', () => {
  it('garde le prix habituel sans offre en cours', () => {
    expect(priceProduct(product, [], now)).toEqual({ price: 4000, regularPrice: 4000, compareAtPrice: null, discountPercent: null, promotion: null });
  });

  it('applique une remise en pourcentage, arrondie au franc inférieur', () => {
    expect(priceProduct({ ...product, price: 3333 }, [promo({ percentOff: 15 })], now)).toMatchObject({ price: 2833, regularPrice: 3333, compareAtPrice: 3333, discountPercent: 15 });
  });

  it('retient l’offre la plus avantageuse entre produit et boutique entière', () => {
    const r = priceProduct(product, [promo({ id: 'shop', percentOff: 10 }), promo({ id: 'prod', productId: 'x', kind: 'price', promoPrice: 2500, percentOff: null })], now);
    expect(r).toMatchObject({ price: 2500, promotion: { id: 'prod' } });
  });

  it('ignore les offres annulées, terminées, à venir ou visant un autre produit', () => {
    const r = priceProduct(
      product,
      [
        promo({ status: 'cancelled' }),
        promo({ endsAt: new Date('2026-11-27T12:00:00Z') }),
        promo({ startsAt: new Date('2026-11-27T12:00:01Z') }),
        promo({ productId: 'autre' }),
      ],
      now,
    );
    expect(r.promotion).toBeNull();
  });

  it('montre comme prix barré le plus élevé du prix habituel et du prix barré saisi', () => {
    expect(priceProduct({ ...product, compareAtPrice: 5000 }, [promo({ percentOff: 50 })], now)).toMatchObject({ price: 2000, compareAtPrice: 5000, discountPercent: 60 });
  });
});
