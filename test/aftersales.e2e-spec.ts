import { randomUUID } from 'node:crypto';
import { DB, Db } from '../src/db/db.module';
import { PushService } from '../src/modules/push/push.service';
import { ACCOUNTS, LedgerService } from '../src/modules/wallet/ledger.service';
import { FakeFedaPay } from './fake-fedapay';
import { createShop, PNG, Session, setAccountType, startApp, TestContext } from './helpers';

describe('Versements, réclamations, avis, confiance et notifications sur le téléphone', () => {
  let fake: FakeFedaPay;
  let ctx: TestContext;
  let admin: Session;
  let finance: Session;
  let owner: Session;
  let client: Session;
  let driver: Session;
  let stranger: Session;
  let shopId: string;
  let variantId: string;
  let addressId: string;
  const WH = 'wh_sandbox_secret_des_notifications';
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
  const wallet = async (s: Session) => (await http().get('/v1/wallet').set(s.auth).expect(200)).body.balance as number;
  const shopFunds = async () => (await http().get(`/v1/shops/${shopId}/funds`).set(owner.auth).expect(200)).body;
  const ageOrder = (orderId: string, hours: number) => ctx.query(`update orders set completed_at = now() - make_interval(hours => $2) where id = $1`, [orderId, hours]);

  const checkout = async (fulfillment: 'delivery' | 'pickup', quantity = 1) =>
    (
      await http()
        .post('/v1/orders')
        .set(client.auth)
        .send({ checkoutId: randomUUID(), items: [{ variantId, quantity }], fulfillment, ...(fulfillment === 'delivery' ? { addressId } : {}) })
        .expect(201)
    ).body.orders[0];

  /** Commande livrée de bout en bout : boutique, livreur, code de remise. */
  const deliveredOrder = async () => {
    const o = await checkout('delivery');
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
    const missions = (await http().get('/v1/driver/missions/available').set(driver.auth).expect(200)).body as { id: string; orderId: string }[];
    const m = missions.find((x) => x.orderId === o.id)!;
    await http().post(`/v1/driver/missions/${m.id}/accept`).set(driver.auth).expect(200);
    await http().post(`/v1/driver/missions/${m.id}/pickup`).set(driver.auth).expect(200);
    await http().post(`/v1/driver/missions/${m.id}/deliver`).set(driver.auth).send({ code: o.handoverCode }).expect(200);
    return o as { id: string; number: string; total: number; itemsTotal: number; deliveryFee: number };
  };
  const collectedOrder = async () => {
    const o = await checkout('pickup');
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/collect`).set(owner.auth).send({ code: o.handoverCode }).expect(200);
    return o as { id: string; number: string; total: number; itemsTotal: number };
  };

  beforeAll(async () => {
    fake = await new FakeFedaPay().start();
    ctx = await startApp({ FEDAPAY_API_BASE: fake.url, PUBLIC_API_URL: 'https://konect.example' });
    admin = await ctx.login('0197500001');
    finance = await ctx.login('0197500002');
    owner = await ctx.login('0197500003');
    client = await ctx.login('0197500004');
    driver = await ctx.login('0197500005');
    stranger = await ctx.login('0197500006');
    await ctx.grantRole(admin.userId, 'admin');
    await ctx.grantRole(finance.userId, 'finance');
    for (const [s, name] of [
      [owner, 'Afi Houngbédji'],
      [client, 'Mariam Sanni'],
      [driver, 'Rodrigue Agossou'],
    ] as const) {
      await http().patch('/v1/me').set(s.auth).send({ fullName: name }).expect(200);
    }
    shopId = await createShop(ctx, owner, 'Karité & Co', 'cadjehoun');
    await ctx.query('update shops set verified_at = now() where id = $1', [shopId]);
    await http()
      .patch(`/v1/shops/${shopId}`)
      .set(owner.auth)
      .send({ location: { latitude: 6.36, longitude: 2.39 }, pickupEnabled: true })
      .expect(200);
    const t = (await http().get('/v1/admin/delivery/tariffs').set(admin.auth)).body.suggested;
    await http()
      .post('/v1/admin/delivery/tariffs')
      .set(admin.auth)
      .send({ ...t, reason: 'Tarif de lancement' })
      .expect(201);
    const p = await http()
      .post(`/v1/shops/${shopId}/products`)
      .set(owner.auth)
      .send({ name: 'Beurre de karité', categoryCode: 'beaute', price: 5000, variants: [{ label: '250 g', stock: 100 }] })
      .expect(201);
    variantId = p.body.variants[0].id;
    addressId = (
      await http()
        .post('/v1/me/addresses')
        .set(client.auth)
        .send({ label: 'Maison', zoneCode: 'cadjehoun', details: 'Portail bleu', location: { latitude: 6.37, longitude: 2.4 } })
        .expect(201)
    ).body.id;
    await setAccountType(ctx, driver, 'driver');
    await http()
      .post('/v1/driver/profile')
      .set(driver.auth)
      .send({ vehicleType: 'moto', plate: 'AB 5005 RB', homeZoneCode: 'cadjehoun', zones: ['cadjehoun'], payoutMethod: 'mtn', payoutNumber: '0197500005' })
      .expect(201);
    await ctx.query('update driver_profiles set verified_at = now() where user_id = $1', [driver.userId]);
    await fund(client.userId, 200_000);
  });
  afterAll(async () => {
    await ctx.close();
    await fake.stop();
  });

  describe('avis et score de confiance', () => {
    let delivered: { id: string };
    let collected: { id: string };

    it('montre « Nouveau » tant que la boutique a peu de commandes', async () => {
      const shop = (await http().get('/v1/catalog/shops/karite-et-co').expect(200)).body.shop;
      expect(shop.trust).toMatchObject({ level: 'new', label: 'Nouveau', completedOrders: 0, rating: { average: null, count: 0 } });
    });

    it('refuse un avis avant que la commande soit reçue', async () => {
      const o = await checkout('pickup');
      expect((await http().post(`/v1/orders/${o.id}/review`).set(client.auth).send({ shopRating: 5 }).expect(409)).body.error.code).toBe('ORDER_NOT_COMPLETED');
      await http().post(`/v1/orders/${o.id}/cancel`).set(client.auth).expect(200);
    });

    it('note la boutique et le livreur une seule fois, seulement par le client', async () => {
      delivered = await deliveredOrder();
      collected = await collectedOrder();
      expect((await http().post(`/v1/orders/${delivered.id}/review`).set(stranger.auth).send({ shopRating: 1 }).expect(404)).body.error.code).toBe('NOT_FOUND');
      expect((await http().post(`/v1/orders/${delivered.id}/review`).set(client.auth).send({ shopRating: 6 }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      const r = await http().post(`/v1/orders/${delivered.id}/review`).set(client.auth).send({ shopRating: 5, shopComment: 'Très bon karité', driverRating: 4 }).expect(201);
      expect(r.body).toMatchObject({ shop: { rating: 5, comment: 'Très bon karité' }, driver: { rating: 4 } });
      expect((await http().post(`/v1/orders/${delivered.id}/review`).set(client.auth).send({ shopRating: 1 }).expect(409)).body.error.code).toBe('REVIEW_EXISTS');
      expect((await http().post(`/v1/orders/${collected.id}/review`).set(client.auth).send({ shopRating: 4, driverRating: 5 }).expect(400)).body.error.code).toBe('NO_DRIVER');
      await http().post(`/v1/orders/${collected.id}/review`).set(client.auth).send({ shopRating: 4 }).expect(201);
    });

    it('publie les avis avec le prénom seulement, et calcule le score après trois commandes', async () => {
      const reviews = (await http().get('/v1/catalog/shops/karite-et-co/reviews').expect(200)).body;
      expect(reviews[0]).toMatchObject({ author: 'Mariam' });
      expect(JSON.stringify(reviews)).not.toContain('Sanni');
      await collectedOrder();
      const trust = (await http().get(`/v1/shops/${shopId}/trust`).set(owner.auth).expect(200)).body;
      expect(trust.completedOrders).toBe(3);
      expect(trust.rating).toEqual({ average: 4.5, count: 2 });
      expect(trust.level).not.toBe('new');
      expect(trust.score).toBeGreaterThanOrEqual(80);
      await http().get(`/v1/shops/${shopId}/trust`).set(stranger.auth).expect(404);
      const mine = (await http().get('/v1/driver/trust').set(driver.auth).expect(200)).body;
      expect(mine).toMatchObject({ completedOrders: 1, rating: { average: 4, count: 1 }, level: 'new' });
      const tracking = (await http().get(`/v1/orders/${delivered.id}/tracking`).set(client.auth).expect(200)).body;
      expect(tracking.driver).toMatchObject({ rating: { average: 4, count: 1 } });
    });

    it('laisse l’équipe classer par score et masquer un avis abusif', async () => {
      await http().get('/v1/admin/trust?type=shop').set(owner.auth).expect(403);
      const shops = (await http().get('/v1/admin/trust?type=shop').set(admin.auth).expect(200)).body;
      expect(shops[0]).toMatchObject({ name: 'Karité & Co', trust: { completedOrders: 3 } });
      const drivers = (await http().get('/v1/admin/trust?type=driver').set(finance.auth).expect(200)).body;
      expect(drivers[0]).toMatchObject({ name: 'Rodrigue Agossou' });
      const list = (await http().get('/v1/admin/reviews').set(admin.auth).expect(200)).body as { id: string; targetType: string; rating: number }[];
      const shopReview = list.find((r) => r.targetType === 'shop' && r.rating === 4)!;
      expect((await http().post(`/v1/admin/reviews/${shopReview.id}/hide`).set(admin.auth).send({ reason: 'x' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      await http().post(`/v1/admin/reviews/${shopReview.id}/hide`).set(admin.auth).send({ reason: 'Avis hors sujet' }).expect(200);
      expect((await http().get(`/v1/shops/${shopId}/trust`).set(owner.auth).expect(200)).body.rating).toEqual({ average: 5, count: 1 });
    });
  });

  describe('réclamations', () => {
    let order: { id: string; number: string; total: number; itemsTotal: number };
    let claimId: string;

    it('refuse une réclamation sur une commande pas encore reçue', async () => {
      const o = await checkout('pickup');
      expect((await http().post(`/v1/orders/${o.id}/claim`).set(client.auth).send({ reason: 'damaged', description: 'Le pot était cassé.' }).expect(409)).body.error.code).toBe('ORDER_NOT_COMPLETED');
      await http().post(`/v1/orders/${o.id}/cancel`).set(client.auth).expect(200);
    });

    it('ouvre une réclamation dans le délai, une seule par commande', async () => {
      order = await deliveredOrder();
      const as = (await http().get(`/v1/orders/${order.id}/after-sale`).set(client.auth).expect(200)).body;
      expect(as).toMatchObject({ canClaim: true, claim: null, claimWindowHours: 72, canReview: true, canRateDriver: true });
      expect(
        (
          await http()
            .post(`/v1/orders/${order.id}/claim`)
            .set(client.auth)
            .send({ reason: 'damaged', description: 'Pot cassé', requestedAmount: order.total + 1 })
            .expect(400)
        ).body.error.code,
      ).toBe('VALIDATION_FAILED');
      expect(
        (
          await http()
            .post(`/v1/orders/${order.id}/claim`)
            .set(client.auth)
            .send({ reason: 'damaged', description: 'Le pot est arrivé cassé.', requestedAmount: order.total + 1 })
            .expect(400)
        ).body.error.code,
      ).toBe('CLAIM_AMOUNT_TOO_HIGH');
      const c = await http().post(`/v1/orders/${order.id}/claim`).set(client.auth).send({ reason: 'damaged', description: 'Le pot est arrivé cassé.', requestedAmount: 3000 }).expect(201);
      claimId = c.body.id;
      expect(c.body).toMatchObject({ number: expect.stringMatching(/^R\d+$/), status: 'open', reasonLabel: 'Article abîmé', requestedAmount: 3000 });
      expect((await http().post(`/v1/orders/${order.id}/claim`).set(client.auth).send({ reason: 'other', description: 'Encore une fois.' }).expect(409)).body.error.code).toBe('CLAIM_EXISTS');
      const notes = (await http().get('/v1/me/notifications').set(owner.auth).expect(200)).body.items as { kind: string }[];
      expect(notes.some((n) => n.kind === 'claim.opened')).toBe(true);
    });

    it('garde la photo privée : client, boutique concernée et équipe seulement', async () => {
      const r = await http().post(`/v1/orders/${order.id}/claim/photo`).set(client.auth).attach('file', PNG, 'pot.png').expect(201);
      const url = r.body.photoUrl as string;
      expect(url).toMatch(/^\/v1\/files\//);
      await http().get(url).set(client.auth).expect(200);
      await http().get(url).set(owner.auth).expect(200);
      await http().get(url).set(admin.auth).expect(200);
      await http().get(url).set(stranger.auth).expect(404);
      await http().get(url).expect(404);
    });

    it('retient l’argent de la commande pendant le délai et tant que la réclamation est ouverte', async () => {
      const f = await shopFunds();
      expect(f.held).toBeGreaterThanOrEqual(order.itemsTotal);
      expect(f.available).toBe(f.balance - f.held);
    });

    it('fait répondre la boutique puis trancher l’équipe, avec remboursement pris sur la boutique', async () => {
      await http().post(`/v1/shops/${shopId}/claims/${claimId}/reply`).set(stranger.auth).send({ response: 'Rien à voir' }).expect(404);
      const rep = await http().post(`/v1/shops/${shopId}/claims/${claimId}/reply`).set(owner.auth).send({ response: 'Désolés, nous remboursons la moitié.' }).expect(200);
      expect(rep.body.status).toBe('answered');
      expect((await http().get(`/v1/shops/${shopId}/orders/${order.id}/claim`).set(owner.auth).expect(200)).body.shopResponse).toBe('Désolés, nous remboursons la moitié.');
      await http().post(`/v1/admin/claims/${claimId}/decision`).set(finance.auth).send({ outcome: 'refund', amount: 2500, chargedTo: 'shop', note: 'Pot cassé' }).expect(403);
      expect((await http().post(`/v1/admin/claims/${claimId}/decision`).set(admin.auth).send({ outcome: 'refund', note: 'Pot cassé' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      const before = await wallet(client);
      const shopBefore = (await shopFunds()).balance;
      const d = await http()
        .post(`/v1/admin/claims/${claimId}/decision`)
        .set(admin.auth)
        .send({ outcome: 'refund', amount: 2500, chargedTo: 'shop', note: 'Photo à l’appui : pot cassé.' })
        .expect(200);
      expect(d.body).toMatchObject({ status: 'refunded', refundAmount: 2500, chargedTo: 'shop' });
      expect(await wallet(client)).toBe(before + 2500);
      expect((await shopFunds()).balance).toBe(shopBefore - 2500);
      expect((await http().post(`/v1/admin/claims/${claimId}/decision`).set(admin.auth).send({ outcome: 'reject', note: 'Encore' }).expect(409)).body.error.code).toBe('CLAIM_CLOSED');
      const as = (await http().get(`/v1/orders/${order.id}/after-sale`).set(client.auth).expect(200)).body;
      expect(as).toMatchObject({ canClaim: false, claim: { status: 'refunded', decisionNote: 'Photo à l’appui : pot cassé.' } });
      expect((await http().get(`/v1/shops/${shopId}/trust`).set(owner.auth).expect(200)).body.upheldClaims).toBe(1);
    });

    it('refuse, ou fait payer KÓNÉCT, sans toucher au solde de la boutique', async () => {
      const a = await collectedOrder();
      const ca = (await http().post(`/v1/orders/${a.id}/claim`).set(client.auth).send({ reason: 'wrong_item', description: 'Ce n’est pas le bon parfum.' }).expect(201)).body;
      const b = await collectedOrder();
      const cb = (await http().post(`/v1/orders/${b.id}/claim`).set(client.auth).send({ reason: 'missing_item', description: 'Il manque le savon.' }).expect(201)).body;
      const shopBefore = (await shopFunds()).balance;
      const walletBefore = await wallet(client);
      await http().post(`/v1/admin/claims/${ca.id}/decision`).set(admin.auth).send({ outcome: 'reject', note: 'Article conforme à la commande.' }).expect(200);
      await http().post(`/v1/admin/claims/${cb.id}/decision`).set(admin.auth).send({ outcome: 'refund', amount: 1000, chargedTo: 'platform', note: 'Geste commercial.' }).expect(200);
      expect((await shopFunds()).balance).toBe(shopBefore);
      expect(await wallet(client)).toBe(walletBefore + 1000);
      const [exp] = await ctx.query<{ total: string }>(
        "select coalesce(sum(p.amount), 0)::text as total from ledger_postings p join ledger_accounts a on a.id = p.account_id where a.code = 'platform:expense:claims'",
      );
      expect(Number(exp.total)).toBe(1000);
      const list = (await http().get('/v1/admin/claims').set(admin.auth).expect(200)).body;
      expect(list.length).toBeGreaterThanOrEqual(3);
    });

    it('ferme les réclamations après le délai', async () => {
      const o = await collectedOrder();
      await ageOrder(o.id, 73);
      expect((await http().post(`/v1/orders/${o.id}/claim`).set(client.auth).send({ reason: 'other', description: 'Trop tard pour se plaindre.' }).expect(409)).body.error.code).toBe(
        'CLAIM_WINDOW_CLOSED',
      );
      expect((await http().get(`/v1/orders/${o.id}/after-sale`).set(client.auth).expect(200)).body.canClaim).toBe(false);
    });

    it('laisse le client retirer sa réclamation', async () => {
      const o = await collectedOrder();
      await http().post(`/v1/orders/${o.id}/claim`).set(client.auth).send({ reason: 'other', description: 'Finalement tout va bien.' }).expect(201);
      expect((await http().post(`/v1/orders/${o.id}/claim/withdraw`).set(client.auth).expect(200)).body.status).toBe('withdrawn');
    });
  });

  describe('versements Mobile Money', () => {
    let payoutId: string;
    let payoutNumber: string;

    beforeAll(async () => {
      // Toutes les commandes passent hors du délai de réclamation : leur argent est disponible.
      await ctx.query("update orders set completed_at = now() - interval '100 hours' where completed_at is not null");
    });

    it('montre le solde disponible et refuse les demandes hors règles', async () => {
      const f = await shopFunds();
      expect(f.held).toBe(0);
      expect(f.available).toBe(f.balance);
      expect(f.minPayout).toBe(1000);
      await http().get(`/v1/shops/${shopId}/funds`).set(client.auth).expect(404);
      expect((await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 500, method: 'mtn', phone: '0197500003' }).expect(400)).body.error.code).toBe('PAYOUT_TOO_SMALL');
      expect(
        (
          await http()
            .post(`/v1/shops/${shopId}/payouts`)
            .set(owner.auth)
            .send({ amount: f.available + 1, method: 'mtn', phone: '0197500003' })
            .expect(409)
        ).body.error,
      ).toMatchObject({ code: 'INSUFFICIENT_FUNDS', details: { available: f.available } });
      expect((await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 2000, method: 'mtn', phone: '0612345678' }).expect(400)).body.error.code).toBe('PHONE_INVALID');
    });

    it('met l’argent de côté à la demande, une demande ouverte à la fois', async () => {
      const before = await shopFunds();
      const r = await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 5000, method: 'mtn', phone: '01 97 50 00 03' }).expect(201);
      payoutId = r.body.id;
      payoutNumber = r.body.number;
      expect(r.body).toMatchObject({ number: expect.stringMatching(/^V\d+$/), status: 'requested', amount: 5000, phone: '+229 01 97 50 00 03', recipientName: 'Afi Houngbédji' });
      const after = await shopFunds();
      expect(after.balance).toBe(before.balance - 5000);
      expect(after.openPayout).toMatchObject({ number: payoutNumber, status: 'requested' });
      expect((await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 1000, method: 'mtn', phone: '0197500003' }).expect(409)).body.error.code).toBe('PAYOUT_ALREADY_OPEN');
      const notes = (await http().get('/v1/me/notifications').set(finance.auth).expect(200)).body.items as { kind: string }[];
      expect(notes.some((n) => n.kind === 'payout.requested')).toBe(true);
    });

    it('exige FedaPay configuré et des versements activés sur le compte', async () => {
      expect((await http().post(`/v1/admin/payouts/${payoutId}/approve`).set(admin.auth).expect(503)).body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');
      await http().put('/v1/admin/settings/fedapay').set(admin.auth).send({ environment: 'sandbox', secretKey: fake.acceptedKey, webhookSecret: WH, reason: 'Mise en place' }).expect(200);
      fake.payoutsEnabled = false;
      const res = await http().post(`/v1/admin/payouts/${payoutId}/approve`).set(admin.auth).expect(502);
      expect(res.body.error).toMatchObject({ code: 'PAYOUT_PROVIDER_ERROR' });
      expect(res.body.error.message).toContain('activés');
      expect((await http().get('/v1/admin/payouts').set(admin.auth).expect(200)).body[0]).toMatchObject({ id: payoutId, status: 'requested' });
      fake.payoutsEnabled = true;
    });

    it('envoie par FedaPay sans jamais créer deux versements, puis enregistre l’arrivée', async () => {
      fake.failPath = '/v1/payouts/start';
      await http().post(`/v1/admin/payouts/${payoutId}/approve`).set(admin.auth).expect(502);
      expect(fake.payouts.size).toBe(1);
      await http().post(`/v1/admin/payouts/${payoutId}/approve`).set(owner.auth).expect(403);
      const r = await http().post(`/v1/admin/payouts/${payoutId}/approve`).set(finance.auth).expect(200);
      expect(r.body.status).toBe('sending');
      expect(fake.payouts.size).toBe(1);
      const [remote] = [...fake.payouts.values()];
      expect(remote).toMatchObject({ amount: 5000, merchant_reference: payoutNumber, status: 'started', currency: { iso: 'XOF' } });
      expect(remote.customer).toMatchObject({ firstname: 'Afi', lastname: 'Houngbédji', phone_number: { number: '+2290197500003', country: 'bj' } });
      expect(String(remote.customer!.email)).toMatch(/^versement-[0-9a-f]{8}@konect\.example$/);
      expect((await http().post(`/v1/admin/payouts/${payoutId}/sync`).set(admin.auth).expect(200)).body.status).toBe('sending');
      const fundsBefore = (await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body.fedapayFunds;
      fake.setPayout(remote.id, { status: 'sent' });
      expect((await http().post(`/v1/admin/payouts/${payoutId}/sync`).set(admin.auth).expect(200)).body.status).toBe('sent');
      const check = (await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body;
      expect(check).toMatchObject({ balanced: true, fedapayFunds: fundsBefore - 5000, payoutsPending: 0 });
      const list = (await http().get(`/v1/shops/${shopId}/payouts`).set(owner.auth).expect(200)).body;
      expect(list[0]).toMatchObject({ number: payoutNumber, status: 'sent', statusLabel: 'Versé' });
      const notes = (await http().get('/v1/me/notifications').set(owner.auth).expect(200)).body.items as { kind: string }[];
      expect(notes.some((n) => n.kind === 'payout.sent')).toBe(true);
    });

    it('rend l’argent au livreur quand FedaPay signale un échec par notification', async () => {
      const f = (await http().get('/v1/driver/funds').set(driver.auth).expect(200)).body;
      expect(f.available).toBeGreaterThan(0);
      const p = (await http().post('/v1/driver/payouts').set(driver.auth).send({ amount: f.available, method: 'mtn', phone: '0197500005' }).expect(201)).body;
      expect((await http().get('/v1/driver/funds').set(driver.auth).expect(200)).body.balance).toBe(0);
      await http().post(`/v1/admin/payouts/${p.id}/approve`).set(admin.auth).expect(200);
      const remote = [...fake.payouts.values()].find((x) => x.merchant_reference === p.number)!;
      fake.setPayout(remote.id, { status: 'failed' });
      const { body, header } = FakeFedaPay.webhook(WH, 'payout.failed', remote.id);
      const hook = await http().post('/v1/webhooks/fedapay').set('Content-Type', 'application/json').set('X-FEDAPAY-SIGNATURE', header).send(body).expect(200);
      expect(hook.body.outcome).toBe('payout_failed');
      expect((await http().get('/v1/driver/funds').set(driver.auth).expect(200)).body.balance).toBe(f.available);
      expect((await http().get('/v1/driver/payouts').set(driver.auth).expect(200)).body[0]).toMatchObject({ status: 'failed', reason: expect.stringContaining('opérateur') });
    });

    it('permet de refuser, d’annuler, ou de payer hors de FedaPay', async () => {
      const start = (await shopFunds()).balance;
      const a = (await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 1000, method: 'moov', phone: '0197500003' }).expect(201)).body;
      await http().post(`/v1/admin/payouts/${a.id}/reject`).set(admin.auth).send({ reason: 'Numéro au nom d’un tiers' }).expect(200);
      expect((await shopFunds()).balance).toBe(start);
      const b = (await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 1000, method: 'moov', phone: '0197500003' }).expect(201)).body;
      expect((await http().post(`/v1/shops/${shopId}/payouts/${b.id}/cancel`).set(owner.auth).expect(200)).body.status).toBe('cancelled');
      expect((await shopFunds()).balance).toBe(start);
      const c = (await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 1500, method: 'celtiis', phone: '0197500003' }).expect(201)).body;
      expect((await http().post(`/v1/admin/payouts/${c.id}/paid-manually`).set(admin.auth).send({ reference: 'CEL-778899' }).expect(200)).body).toMatchObject({
        status: 'paid_manually',
        manualReference: 'CEL-778899',
      });
      expect((await shopFunds()).balance).toBe(start - 1500);
      expect((await http().post(`/v1/shops/${shopId}/payouts/${c.id}/cancel`).set(owner.auth).expect(409)).body.error.code).toBe('PAYOUT_STATE_CHANGED');
      const check = (await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body;
      expect(check).toMatchObject({ balanced: true, payoutsPending: 0 });
    });

    it('fait régler le minimum par l’administrateur', async () => {
      await http().put('/v1/admin/settings/payouts').set(finance.auth).send({ minAmount: 2000, reason: 'Frais de versement' }).expect(403);
      expect((await http().put('/v1/admin/settings/payouts').set(admin.auth).send({ minAmount: 2000, reason: 'Frais de versement' }).expect(200)).body).toMatchObject({ minAmount: 2000 });
      expect((await http().post(`/v1/shops/${shopId}/payouts`).set(owner.auth).send({ amount: 1500, method: 'mtn', phone: '0197500003' }).expect(400)).body.error.code).toBe('PAYOUT_TOO_SMALL');
    });
  });

  describe('notifications sur le téléphone', () => {
    const sent: { endpoint: string; payload: Record<string, string> }[] = [];
    const original = PushService.sender;
    const FCM = 'https://fcm.googleapis.com/fcm/send/abc123def456ghi789';
    const keys = { p256dh: 'BNc1fQeXvZ3mIJy0kU3cK1fQeXvZ3mIJy0kU3cK1fQeXvZ3mIJy0kU3cK1fQeX', auth: 'tBHItJI5svbpez7KI4CCXg' };
    beforeAll(() => {
      PushService.sender = async (target, payload) => {
        if (target.endpoint.endsWith('gone')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
        sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
        return { statusCode: 201 };
      };
    });
    afterAll(() => {
      PushService.sender = original;
    });
    const push = () => ctx.app.get(PushService);

    it('donne une clé publique stable', async () => {
      const a = (await http().get('/v1/push/key').expect(200)).body.publicKey;
      const b = (await http().get('/v1/push/key').expect(200)).body.publicKey;
      expect(a).toMatch(/^[A-Za-z0-9_-]{80,}$/);
      expect(b).toBe(a);
      const [row] = await ctx.query<{ value: unknown }>("select value from platform_settings where key = 'push.vapid'");
      expect(JSON.stringify(row.value)).not.toContain('"privateKey":"');
    });

    it('n’accepte que les services de notification des navigateurs', async () => {
      expect((await http().post('/v1/me/push-subscriptions').set(owner.auth).send({ endpoint: 'https://evil.example/collect/123456789', keys }).expect(400)).body.error.code).toBe(
        'PUSH_ENDPOINT_REFUSED',
      );
      expect((await http().post('/v1/me/push-subscriptions').set(owner.auth).send({ endpoint: 'http://fcm.googleapis.com/fcm/send/abc123456', keys }).expect(400)).body.error.code).toBe(
        'PUSH_ENDPOINT_REFUSED',
      );
      await http().post('/v1/me/push-subscriptions').set(owner.auth).send({ endpoint: FCM, keys }).expect(201);
      expect((await http().get('/v1/me/push-subscriptions').set(owner.auth).expect(200)).body).toHaveLength(1);
    });

    it('envoie une nouvelle commande sur le téléphone de la boutique, avec l’écran à ouvrir', async () => {
      await push().dispatchOnce(500);
      sent.length = 0;
      const o = await checkout('pickup');
      await push().dispatchOnce();
      const msg = sent.find((s) => s.endpoint === FCM && s.payload.title.includes(o.number));
      expect(msg?.payload).toMatchObject({ url: `#/b/commande/${o.id}` });
      sent.length = 0;
      await push().dispatchOnce();
      expect(sent).toHaveLength(0);
    });

    it('n’envoie pas les vieilles notifications et oublie les téléphones désabonnés', async () => {
      await ctx.query("insert into notifications (user_id, kind, title, body, created_at) values ($1, 'test', 'Ancienne', 'Trop tard', now() - interval '2 hours')", [owner.userId]);
      sent.length = 0;
      await push().dispatchOnce();
      expect(sent).toHaveLength(0);
      await http()
        .post('/v1/me/push-subscriptions')
        .set(owner.auth)
        .send({ endpoint: `${FCM}gone`, keys })
        .expect(201);
      expect((await http().post('/v1/me/push-subscriptions/test').set(owner.auth).expect(200)).body.sent).toBe(1);
      expect((await http().get('/v1/me/push-subscriptions').set(owner.auth).expect(200)).body).toHaveLength(1);
      await http().post('/v1/me/push-subscriptions/remove').set(owner.auth).send({ endpoint: FCM }).expect(200);
      expect((await http().get('/v1/me/push-subscriptions').set(owner.auth).expect(200)).body).toHaveLength(0);
    });
  });
});
