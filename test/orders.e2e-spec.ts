import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { DB, Db } from '../src/db/db.module';
import { ACCOUNTS, LedgerService } from '../src/modules/wallet/ledger.service';
import { createShop, PNG, Session, startApp, TestContext, setAccountType } from './helpers';

describe('Vitrine, promotions, partage, commandes, livraison et suivi', () => {
  let ctx: TestContext;
  let admin: Session;
  let owner: Session;
  let client: Session;
  let driver: Session;
  let driver2: Session;
  let shopId: string;
  let productId: string;
  let variantId: string;
  let addressId: string;

  const http = () => ctx.http();
  const fund = async (userId: string, amount: number) => {
    const db = ctx.app.get<Db>(DB);
    const ledger = ctx.app.get(LedgerService);
    await db.transaction((tx) =>
      ledger.post(tx, {
        kind: 'test.funding',
        reference: randomUUID(),
        memo: 'Alimentation de test',
        lines: [
          { code: ACCOUNTS.fedapayFunds, kind: 'asset', amount },
          { code: ACCOUNTS.userWallet(userId), kind: 'liability', ownerUserId: userId, amount: -amount },
        ],
      }),
    );
  };
  const balance = async (s: Session) => (await http().get('/v1/wallet').set(s.auth).expect(200)).body.balance as number;
  const makeDriver = async (local: string) => {
    const s = await ctx.login(local);
    await setAccountType(ctx, s, 'driver');
    await http()
      .post('/v1/driver/profile')
      .set(s.auth)
      .send({ vehicleType: 'moto', plate: `AB ${local.slice(-4)} RB`, homeZoneCode: 'cadjehoun', zones: ['cadjehoun'], payoutMethod: 'mtn', payoutNumber: local })
      .expect(201);
    return s;
  };

  beforeAll(async () => {
    ctx = await startApp({ PUBLIC_API_URL: 'https://konect.example' });
    admin = await ctx.login('0197900001');
    owner = await ctx.login('0197900002');
    client = await ctx.login('0197900003');
    await ctx.grantRole(admin.userId, 'admin');
    shopId = await createShop(ctx, owner, 'Karité & Co');
    await ctx.query('update shops set verified_at = now() where id = $1', [shopId]);
    const t = (await http().get('/v1/admin/delivery/tariffs').set(admin.auth)).body.suggested;
    await http().post('/v1/admin/delivery/tariffs').set(admin.auth).send({ ...t, reason: 'Tarif de lancement' }).expect(201);
    await http().post('/v1/admin/commission-rates').set(admin.auth).send({ kind: 'shop', rateBps: 1000, reason: 'Commission de lancement' }).expect(201);
    await http().post('/v1/admin/commission-rates').set(admin.auth).send({ kind: 'driver', rateBps: 1000, reason: 'Commission de lancement' }).expect(201);
    const p = await http()
      .post(`/v1/shops/${shopId}/products`)
      .set(owner.auth)
      .send({ name: 'Beurre de karité', categoryCode: 'beaute', price: 4000, variants: [{ label: '250 g', stock: 10 }] })
      .expect(201);
    productId = p.body.id;
    variantId = p.body.variants[0].id;
    await http().post(`/v1/shops/${shopId}/products/${productId}/images`).set(owner.auth).attach('file', PNG, 'k.png').expect(201);
    addressId = (
      await http()
        .post('/v1/me/addresses')
        .set(client.auth)
        .send({ label: 'Maison', zoneCode: 'fidjrosse', details: 'Portail bleu', location: { latitude: 6.37, longitude: 2.43 } })
        .expect(201)
    ).body.id;
  });
  afterAll(() => ctx.close());

  describe('fiche publique de la boutique', () => {
    it('publie téléphone, repères, position, réseaux sociaux et retrait sur place', async () => {
      const bad = await http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ socials: { facebook: 'facebook.com/karite' } }).expect(400);
      expect(bad.body.error.code).toBe('SOCIAL_LINK_INVALID');
      await http()
        .patch(`/v1/shops/${shopId}`)
        .set(owner.auth)
        .send({
          location: { latitude: 6.36, longitude: 2.39 },
          addressDetails: 'Face à la pharmacie, 1er étage',
          socials: { facebook: 'https://facebook.com/karite', instagram: 'https://instagram.com/karite', whatsapp: '01 97 11 11 11' },
        })
        .expect(200);
      const res = await http().get('/v1/catalog/shops/karite-et-co').expect(200);
      expect(res.body.shop).toMatchObject({
        phone: '+229 01 97 11 11 11',
        addressDetails: 'Face à la pharmacie, 1er étage',
        location: { latitude: 6.36, longitude: 2.39 },
        mapsUrl: 'https://www.google.com/maps/search/?api=1&query=6.36,2.39',
        pickupEnabled: true,
        socials: { facebook: 'https://facebook.com/karite', instagram: 'https://instagram.com/karite', whatsapp: 'https://wa.me/2290197111111' },
      });
    });
  });

  describe('catégories propres à la boutique', () => {
    let catId: string;
    it('crée une catégorie, refuse un doublon, la range dans la vitrine', async () => {
      catId = (await http().post(`/v1/shops/${shopId}/categories`).set(owner.auth).send({ name: 'Soins du corps' }).expect(201)).body.id;
      expect((await http().post(`/v1/shops/${shopId}/categories`).set(owner.auth).send({ name: 'soins du CORPS' }).expect(409)).body.error.code).toBe('CATEGORY_EXISTS');
      await http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ shopCategoryId: catId }).expect(200);
      const shop = await http().get('/v1/catalog/shops/karite-et-co').expect(200);
      expect(shop.body.categories).toEqual([expect.objectContaining({ id: catId, name: 'Soins du corps', products: 1 })]);
      const filtered = await http().get(`/v1/catalog/products?shopCategory=${catId}`).expect(200);
      expect(filtered.body.items.map((i: { id: string }) => i.id)).toEqual([productId]);
    });

    it('refuse la catégorie d’une autre boutique, et garde les produits quand on supprime la catégorie', async () => {
      const other = await ctx.login('0197900009');
      const otherShop = await createShop(ctx, other, 'Autre boutique');
      const foreign = (await http().post(`/v1/shops/${otherShop}/categories`).set(other.auth).send({ name: 'Divers' }).expect(201)).body.id;
      expect((await http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ shopCategoryId: foreign }).expect(400)).body.error.code).toBe('SHOP_CATEGORY_INVALID');
      const tmp = (await http().post(`/v1/shops/${shopId}/categories`).set(owner.auth).send({ name: 'Éphémère' }).expect(201)).body.id;
      await http().delete(`/v1/shops/${shopId}/categories/${tmp}`).set(owner.auth).expect(204);
      expect((await http().get(`/v1/shops/${shopId}/categories`).set(owner.auth).expect(200)).body).toHaveLength(1);
    });
  });

  describe('promotions limitées dans le temps', () => {
    const promo = (body: Record<string, unknown>) => http().post(`/v1/shops/${shopId}/promotions`).set(owner.auth).send(body);
    const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

    it('applique une remise sur un produit pendant sa période et l’affiche', async () => {
      const p = await promo({ label: 'Black Friday', kind: 'percent', productId, percentOff: 25, endsAt: inHours(48) }).expect(201);
      const item = (await http().get(`/v1/catalog/products/${productId}`).expect(200)).body;
      expect(item).toMatchObject({ price: 3000, regularPrice: 4000, compareAtPrice: 4000, discountPercent: 25, promotion: { id: p.body.id, label: 'Black Friday' } });
      expect((await http().get('/v1/catalog/products?onSale=true').expect(200)).body.items).toHaveLength(1);
    });

    it('refuse un chevauchement, un prix promotionnel trop haut, une offre trop longue', async () => {
      expect((await promo({ label: 'Doublon', kind: 'percent', productId, percentOff: 10, endsAt: inHours(24) }).expect(409)).body.error.code).toBe('PROMOTION_OVERLAP');
      expect((await promo({ label: 'Mauvais', kind: 'price', productId, promoPrice: 4500, startsAt: inHours(100), endsAt: inHours(120) }).expect(400)).body.error.code).toBe(
        'PROMOTION_PRICE_INVALID',
      );
      expect((await promo({ label: 'Trop long', kind: 'percent', percentOff: 5, endsAt: inHours(24 * 100) }).expect(400)).body.error.code).toBe('PROMOTION_TOO_LONG');
    });

    it('n’applique pas une offre programmée avant son début, et retient la meilleure offre en cours', async () => {
      await promo({ label: 'Plus tard', kind: 'percent', percentOff: 50, startsAt: inHours(72), endsAt: inHours(96) }).expect(201);
      await promo({ label: 'Toute la boutique', kind: 'percent', percentOff: 10, endsAt: inHours(24) }).expect(201);
      const item = (await http().get(`/v1/catalog/products/${productId}`).expect(200)).body;
      expect(item.price).toBe(3000);
      expect((await http().get('/v1/catalog/shops/karite-et-co').expect(200)).body.shopWidePromotion).toMatchObject({ label: 'Toute la boutique', percentOff: 10 });
      const list = (await http().get(`/v1/shops/${shopId}/promotions`).set(owner.auth).expect(200)).body;
      expect(list.map((p: { state: string }) => p.state).sort()).toEqual(['running', 'running', 'scheduled']);
    });
  });

  describe('liens de partage', () => {
    it('donne un lien et un texte prêts à publier', async () => {
      const res = await http().get(`/v1/catalog/products/${productId}/share`).expect(200);
      expect(res.body).toMatchObject({ url: `https://konect.example/p/${productId}`, title: 'Beurre de karité' });
      expect(res.body.text).toContain('3 000 FCFA (Black Friday');
    });

    it('sert une page avec aperçu pour les réseaux sociaux et l’invitation à installer l’application', async () => {
      await http().put('/v1/admin/settings/app-links').set(admin.auth).send({ androidUrl: 'https://play.google.com/store/apps/details?id=bj.konect', reason: 'Publication' }).expect(200);
      const page = await http().get(`/p/${productId}`).expect(200);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.text).toContain('<meta property="og:title" content="Beurre de karité — 3 000 FCFA">');
      expect(page.text).toMatch(/<meta property="og:image" content="https:\/\/konect\.example\/v1\/files\/[0-9a-f-]{36}">/);
      expect(page.text).toContain(`href="https://konect.example/app/#/produit/${productId}"`);
      expect(page.text).toContain('Google Play');
      await http().get(`/p/${randomUUID()}`).expect(404);
      expect((await http().get('/s/karite-et-co').expect(200)).text).toContain('Karité &amp; Co sur KÓNÉCT');
    });
  });

  describe('commande livrée', () => {
    let orderId: string;
    let code: string;
    let deliveryId: string;
    const checkout = (body: Record<string, unknown>) => http().post('/v1/orders').set(client.auth).send(body);

    it('refuse un solde insuffisant en indiquant le manque', async () => {
      const res = await checkout({ checkoutId: randomUUID(), items: [{ variantId, quantity: 2 }], fulfillment: 'delivery', addressId }).expect(402);
      // 2 × 3 000 FCFA (remise de 25 %) + 1 100 FCFA de livraison.
      expect(res.body.error).toMatchObject({ code: 'INSUFFICIENT_BALANCE', details: { balance: 0, total: 7100, missing: 7100 } });
    });

    it('paie depuis le portefeuille au prix promotionnel, réserve le stock, une seule fois même si l’envoi est répété', async () => {
      await fund(client.userId, 20000);
      const checkoutId = randomUUID();
      const body = { checkoutId, items: [{ variantId, quantity: 2 }], fulfillment: 'delivery', addressId, note: 'Appelez en arrivant' };
      const [a, b] = await Promise.all([checkout(body), checkout(body)]);
      // Deux envois simultanés du même panier : un seul paiement ; l'autre renvoie la même commande ou un conflit.
      const ok = [a, b].find((r) => r.status === 201)!;
      expect(ok).toBeDefined();
      expect([a, b].every((r) => r.status === 201 || r.status === 409)).toBe(true);
      const o = ok.body.orders[0];
      orderId = o.id;
      code = o.handoverCode;
      expect(o).toMatchObject({ status: 'placed', itemsTotal: 6000, deliveryFee: 1100, total: 7100, fulfillment: 'delivery', shop: { name: 'Karité & Co' } });
      expect(o.items[0]).toMatchObject({ unitPrice: 3000, regularUnitPrice: 4000, quantity: 2 });
      expect(code).toMatch(/^\d{4}$/);
      expect(await balance(client)).toBe(12900);
      const replay = await checkout(body).expect(201);
      expect(replay.body.orders[0].id).toBe(orderId);
      expect(await balance(client)).toBe(12900);
      const [{ stock }] = await ctx.query<{ stock: number }>('select stock from product_variants where id = $1', [variantId]);
      expect(stock).toBe(8);
    });

    it('refuse une rupture de stock sans rien prélever', async () => {
      const res = await checkout({ checkoutId: randomUUID(), items: [{ variantId, quantity: 9 }], fulfillment: 'delivery', addressId }).expect(409);
      expect(res.body.error.code).toBe('OUT_OF_STOCK');
      expect(await balance(client)).toBe(12900);
    });

    it('la boutique accepte puis annonce la commande prête : la course est proposée aux livreurs vérifiés de la zone', async () => {
      expect((await http().get(`/v1/shops/${shopId}/orders?state=active`).set(owner.auth).expect(200)).body[0]).toMatchObject({
        id: orderId,
        client: { phone: '+229 01 97 90 00 03' },
        payout: { commission: 600, net: 5400 },
      });
      await http().post(`/v1/shops/${shopId}/orders/${orderId}/ready`).set(owner.auth).expect(409);
      await http().post(`/v1/shops/${shopId}/orders/${orderId}/accept`).set(owner.auth).expect(200);
      await http().post(`/v1/shops/${shopId}/orders/${orderId}/ready`).set(owner.auth).expect(200);
      expect((await http().post(`/v1/orders/${orderId}/cancel`).set(client.auth).expect(409)).body.error.code).toBe('CANNOT_CANCEL');

      driver = await makeDriver('0197900010');
      driver2 = await makeDriver('0197900011');
      expect((await http().get('/v1/driver/missions/available').set(driver.auth).expect(403)).body.error.code).toBe('DRIVER_NOT_VERIFIED');
      await ctx.query('update driver_profiles set verified_at = now()');
      const available = (await http().get('/v1/driver/missions/available').set(driver.auth).expect(200)).body;
      expect(available).toHaveLength(1);
      expect(available[0]).toMatchObject({ orderNumber: expect.stringMatching(/^K\d+$/), fee: 1100, estimatedEarnings: 990, pickup: { name: 'Karité & Co' }, dropoff: { details: null, clientPhone: null } });
      deliveryId = available[0].id;
    });

    it('donne la course à un seul livreur quand deux la prennent en même temps', async () => {
      const [a, b] = await Promise.all([http().post(`/v1/driver/missions/${deliveryId}/accept`).set(driver.auth), http().post(`/v1/driver/missions/${deliveryId}/accept`).set(driver2.auth)]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      if (b.status === 200) [driver, driver2] = [driver2, driver];
      const current = (await http().get('/v1/driver/missions/current').set(driver.auth).expect(200)).body;
      expect(current.dropoff).toMatchObject({ details: 'Portail bleu', clientPhone: '+229 01 97 90 00 03' });
    });

    it('suit le livreur en direct : position, trajet, distance et temps restants', async () => {
      await http().post('/v1/driver/location').set(driver.auth).send({ latitude: 6.355, longitude: 2.385 }).expect(200);
      let t = (await http().get(`/v1/orders/${orderId}/tracking`).set(client.auth).expect(200)).body;
      expect(t.delivery).toMatchObject({ status: 'assigned', phase: 'to_shop' });
      expect(t.driver).toMatchObject({ plate: expect.stringMatching(/^AB \d{4} RB$/) });
      expect(t.position).toMatchObject({ latitude: 6.355, longitude: 2.385 });
      const before = t.delivery.remainingMinutes;

      await http().post(`/v1/driver/missions/${deliveryId}/pickup`).set(driver.auth).expect(200);
      await http().post('/v1/driver/location').set(driver.auth).send({ latitude: 6.366, longitude: 2.42, heading: 70 }).expect(200);
      t = (await http().get(`/v1/orders/${orderId}/tracking`).set(owner.auth).expect(200)).body;
      expect(t).toMatchObject({ orderStatus: 'in_delivery', delivery: { phase: 'to_client' } });
      expect(t.delivery.remainingKm).toBeLessThan(2);
      expect(t.delivery.remainingMinutes).toBeLessThan(before);
      expect(t.track.length).toBeGreaterThanOrEqual(1);
      const stranger = await ctx.login('0197900099');
      await http().get(`/v1/orders/${orderId}/tracking`).set(stranger.auth).expect(404);
    });

    it('diffuse chaque nouvelle position aux écrans abonnés', async () => {
      const server = ctx.app.getHttpServer();
      if (!server.listening) await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
      const port = (server.address() as AddressInfo).port;
      const ac = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/v1/orders/${orderId}/tracking/stream`, { headers: client.auth, signal: ac.signal });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      const events: { latitude?: number }[] = [];
      let buffer = '';
      const readUntil = async (n: number) => {
        while (events.length < n) {
          const { value } = await reader.read();
          buffer += new TextDecoder().decode(value);
          let i;
          while ((i = buffer.indexOf('\n\n')) >= 0) {
            const chunk = buffer.slice(0, i);
            buffer = buffer.slice(i + 2);
            const data = chunk.split('\n').find((l) => l.startsWith('data: '));
            if (chunk.includes('event: tracking') && data) events.push(JSON.parse(data.slice(6)).position);
          }
        }
      };
      await readUntil(1);
      await http().post('/v1/driver/location').set(driver.auth).send({ latitude: 6.368, longitude: 2.428 }).expect(200);
      await readUntil(2);
      ac.abort();
      expect(events[1]).toMatchObject({ latitude: 6.368, longitude: 2.428 });
    });

    it('remet le colis contre le code du client, puis répartit l’argent', async () => {
      const wrong = code === '0000' ? '1111' : '0000';
      const bad = await http().post(`/v1/driver/missions/${deliveryId}/deliver`).set(driver.auth).send({ code: wrong }).expect(400);
      expect(bad.body.error).toMatchObject({ code: 'HANDOVER_CODE_INVALID', details: { attemptsLeft: 4 } });
      await http().post(`/v1/driver/missions/${deliveryId}/deliver`).set(driver.auth).send({ code }).expect(200);
      const o = (await http().get(`/v1/orders/${orderId}`).set(client.auth).expect(200)).body;
      expect(o).toMatchObject({ status: 'delivered', handoverCode: null });
      expect((await http().get(`/v1/shops/${shopId}/balance`).set(owner.auth).expect(200)).body.balance).toBe(5400);
      expect((await http().get('/v1/driver/earnings').set(driver.auth).expect(200)).body).toMatchObject({ balance: 990, count: 1 });
      const check = (await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body;
      expect(check.balanced).toBe(true);
      const [{ total }] = await ctx.query<{ total: string }>("select (-sum(p.amount))::text total from ledger_postings p join ledger_accounts a on a.id = p.account_id where a.code = 'platform:revenue:commissions'");
      expect(Number(total)).toBe(600 + 110);
    });
  });

  describe('retrait en boutique, annulation et refus', () => {
    const order = async (fulfillment: string) =>
      (await http().post('/v1/orders').set(client.auth).send({ checkoutId: randomUUID(), items: [{ variantId, quantity: 1 }], fulfillment, ...(fulfillment === 'delivery' ? { addressId } : {}) }).expect(201)).body.orders[0];

    it('retrait sur place : sans frais de livraison, code vérifié par la boutique', async () => {
      const o = await order('pickup');
      expect(o).toMatchObject({ deliveryFee: 0, total: 3000, shop: { phone: '+229 01 97 11 11 11', mapsUrl: expect.any(String) } });
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
      const note = (await http().get('/v1/me/notifications').set(client.auth).expect(200)).body.items[0];
      expect(note.body).toContain(`Code de retrait : ${o.handoverCode}`);
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/collect`).set(owner.auth).send({ code: o.handoverCode }).expect(200);
      expect((await http().get(`/v1/shops/${shopId}/balance`).set(owner.auth).expect(200)).body.balance).toBe(5400 + 2700);
    });

    it('le client annule avant acceptation : remboursé et stock rendu', async () => {
      const before = await balance(client);
      const o = await order('delivery');
      expect(await balance(client)).toBe(before - o.total);
      await http().post(`/v1/orders/${o.id}/cancel`).set(client.auth).expect(200);
      expect(await balance(client)).toBe(before);
    });

    it('la boutique refuse avec un motif : remboursé et prévenu', async () => {
      const before = await balance(client);
      const o = await order('delivery');
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/reject`).set(owner.auth).send({ reason: 'Rupture chez le fournisseur' }).expect(200);
      expect(await balance(client)).toBe(before);
      const note = (await http().get('/v1/me/notifications').set(client.auth).expect(200)).body.items[0];
      expect(note).toMatchObject({ kind: 'order.rejected' });
      const [{ stock }] = await ctx.query<{ stock: number }>('select stock from product_variants where id = $1', [variantId]);
      expect(stock).toBe(7);
    });

    it('un livreur ne mène qu’une course à la fois', async () => {
      const mk = async () => {
        const o = await order('delivery');
        await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
        await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
        return o;
      };
      await mk();
      await mk();
      // Les deux courses sont d'abord réservées au livreur en ligne (position récente), seul ; driver2 ne les voit pas encore.
      expect((await http().get('/v1/driver/missions/available').set(driver2.auth).expect(200)).body).toEqual([]);
      const invited = (await http().get('/v1/driver/missions/available').set(driver.auth).expect(200)).body;
      expect(invited).toHaveLength(2);
      expect(invited[0].invitedUntil).toBeTruthy();
      expect((await http().post(`/v1/driver/missions/${invited[0].id}/accept`).set(driver2.auth).expect(409)).body.error.code).toBe('MISSION_RESERVED');
      for (const m of invited) await http().post(`/v1/driver/missions/${m.id}/decline`).set(driver.auth).expect(200);
      // Plus personne en ligne à inviter : la course est proposée à tous.
      const [m1, m2] = (await http().get('/v1/driver/missions/available').set(driver2.auth).expect(200)).body;
      await http().post(`/v1/driver/missions/${m1.id}/accept`).set(driver2.auth).expect(200);
      expect((await http().post(`/v1/driver/missions/${m2.id}/accept`).set(driver2.auth).expect(409)).body.error.code).toBe('DRIVER_BUSY');
      await http().post(`/v1/driver/missions/${m1.id}/release`).set(driver2.auth).expect(204);
      await http().post(`/v1/driver/missions/${m2.id}/accept`).set(driver2.auth).expect(200);
      expect((await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body.balanced).toBe(true);
    });
  });
});
