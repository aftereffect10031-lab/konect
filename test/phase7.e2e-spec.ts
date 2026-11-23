import { randomUUID } from 'node:crypto';
import { DB, Db } from '../src/db/db.module';
import { currentStep, totpAt } from '../src/common/totp';
import { InvoicesService } from '../src/modules/invoices/invoices.service';
import { ACCOUNTS, LedgerService } from '../src/modules/wallet/ledger.service';
import { FakeEmcf } from './fake-emcf';
import { FakeFedaPay } from './fake-fedapay';
import { createShop, e164, Session, setAccountType, startApp, TestContext } from './helpers';

describe('QR de remise, colis absent, retraits, factures et console d’administration', () => {
  let fake: FakeFedaPay;
  let emcf: FakeEmcf;
  let ctx: TestContext;
  let admin: Session;
  let finance: Session;
  let owner: Session;
  let client: Session;
  let driver: Session;
  let stranger: Session;
  let shopId: string;
  let productId: string;
  let variantId: string;
  let addressId: string;
  const http = () => ctx.http();
  const invoicesSvc = () => ctx.app.get(InvoicesService);

  const fund = async (userId: string, amount: number) => {
    const db = ctx.app.get<Db>(DB);
    await db.transaction((tx) =>
      ctx.app.get(LedgerService).post(tx, {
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
  type Order = { id: string; number: string; total: number; itemsTotal: number; handoverCode: string };
  const checkout = async (fulfillment: 'delivery' | 'pickup', quantity = 1): Promise<Order> =>
    (
      await http()
        .post('/v1/orders')
        .set(client.auth)
        .send({ checkoutId: randomUUID(), items: [{ variantId, quantity }], fulfillment, ...(fulfillment === 'delivery' ? { addressId } : {}) })
        .expect(201)
    ).body.orders[0];
  const missionFor = async (orderId: string) => {
    const list = (await http().get('/v1/driver/missions/available').set(driver.auth).expect(200)).body as { id: string; orderId: string }[];
    return list.find((x) => x.orderId === orderId)!;
  };
  /** Commande en route : acceptée, prête, colis chez le livreur. */
  const inDelivery = async () => {
    const o = await checkout('delivery');
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
    const m = await missionFor(o.id);
    const acc = await http().post(`/v1/driver/missions/${m.id}/accept`).set(driver.auth);
    if (acc.status !== 200) throw new Error(`accept ${acc.status} ${JSON.stringify(acc.body)}`);
    await http().post(`/v1/driver/missions/${m.id}/pickup`).set(driver.auth).expect(200);
    return { o, missionId: m.id };
  };
  const delivered = async (via: 'code' | 'qr' = 'code') => {
    const { o, missionId } = await inDelivery();
    await http().post(`/v1/driver/missions/${missionId}/deliver`).set(driver.auth).send({ code: o.handoverCode, via }).expect(200);
    return o;
  };
  const collected = async () => {
    const o = await checkout('pickup');
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/collect`).set(owner.auth).send({ code: o.handoverCode, via: 'qr' }).expect(200);
    return o;
  };
  const ageAcceptance = (orderId: string, minutes: number) => ctx.query(`update orders set accepted_at = now() - make_interval(mins => $2) where id = $1`, [orderId, minutes]);
  const invoicesOf = async (orderId: string) => (await http().get(`/v1/orders/${orderId}/invoices`).set(client.auth).expect(200)).body;

  beforeAll(async () => {
    fake = await new FakeFedaPay().start();
    emcf = await new FakeEmcf().start();
    ctx = await startApp({ FEDAPAY_API_BASE: fake.url, EMCF_API_BASE: `${emcf.url}/api`, PUBLIC_API_URL: 'https://konect.example' });
    admin = await ctx.login('0197700001');
    finance = await ctx.login('0197700002');
    owner = await ctx.login('0197700003');
    client = await ctx.login('0197700004');
    driver = await ctx.login('0197700005');
    stranger = await ctx.login('0197700006');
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
    await http().post('/v1/admin/commission-rates').set(admin.auth).send({ kind: 'shop', rateBps: 1000, reason: 'Commission de lancement' }).expect(201);
    await http().post('/v1/admin/commission-rates').set(admin.auth).send({ kind: 'driver', rateBps: 1000, reason: 'Commission de lancement' }).expect(201);
    const p = await http()
      .post(`/v1/shops/${shopId}/products`)
      .set(owner.auth)
      .send({ name: 'Beurre de karité', categoryCode: 'beaute', price: 5000, variants: [{ label: '250 g', stock: 200 }] })
      .expect(201);
    productId = p.body.id;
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
      .send({ vehicleType: 'moto', plate: 'AB 7007 RB', homeZoneCode: 'cadjehoun', zones: ['cadjehoun'], payoutMethod: 'mtn', payoutNumber: '0197700005' })
      .expect(201);
    await ctx.query('update driver_profiles set verified_at = now() where user_id = $1', [driver.userId]);
    await http()
      .put('/v1/admin/settings/fedapay')
      .set(admin.auth)
      .send({ environment: 'sandbox', secretKey: fake.acceptedKey, webhookSecret: 'wh_sandbox_secret_des_notifications', reason: 'Mise en place' })
      .expect(200);
    await fund(client.userId, 300_000);
  });
  afterAll(async () => {
    await ctx.close();
    await fake.stop();
    await emcf.stop();
  });

  describe('remise par code QR', () => {
    it('accepte le code lu dans le QR et le note au journal', async () => {
      const o = await delivered('qr');
      const [log] = await ctx.query<{ metadata: { via: string } }>(`select metadata from audit_logs where action = 'mission.delivered' and target_id = $1`, [o.id]);
      expect(log.metadata.via).toBe('qr');
      const c = await collected();
      const [log2] = await ctx.query<{ metadata: { via: string } }>(`select metadata from audit_logs where action = 'order.collected' and target_id = $1`, [c.id]);
      expect(log2.metadata.via).toBe('qr');
    });

    it('refuse un canal inconnu', async () => {
      const { o, missionId } = await inDelivery();
      expect((await http().post(`/v1/driver/missions/${missionId}/deliver`).set(driver.auth).send({ code: o.handoverCode, via: 'nfc' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      await http().post(`/v1/driver/missions/${missionId}/deliver`).set(driver.auth).send({ code: o.handoverCode }).expect(200);
    });
  });

  describe('colis absent', () => {
    let missing: Order;
    let missionId: string;

    it('attend le délai, et renvoie vers l’annulation ou la réclamation selon l’état', async () => {
      const placed = await checkout('delivery');
      expect((await http().post(`/v1/orders/${placed.id}/missing`).set(client.auth).send({}).expect(409)).body.error.code).toBe('ORDER_NOT_ACCEPTED');
      await http().post(`/v1/orders/${placed.id}/cancel`).set(client.auth).expect(200);
      const done = await delivered();
      await ageAcceptance(done.id, 300);
      expect((await http().post(`/v1/orders/${done.id}/missing`).set(client.auth).send({}).expect(409)).body.error.code).toBe('ORDER_ALREADY_HANDED_OVER');
      ({ o: missing, missionId } = await inDelivery());
      const res = await http().post(`/v1/orders/${missing.id}/missing`).set(client.auth).send({}).expect(409);
      expect(res.body.error.code).toBe('MISSING_TOO_EARLY');
      const view = (await http().get(`/v1/orders/${missing.id}`).set(client.auth).expect(200)).body;
      expect(view.missing).toMatchObject({ open: false });
    });

    it('rembourse tout de suite, prévient la boutique et le livreur, et organise le retour du colis', async () => {
      await ageAcceptance(missing.id, 120);
      await http().post(`/v1/orders/${missing.id}/missing`).set(stranger.auth).send({}).expect(404);
      const before = await wallet(client);
      const r = await http().post(`/v1/orders/${missing.id}/missing`).set(client.auth).send({ details: 'Personne n’est venu' }).expect(200);
      expect(r.body).toMatchObject({ status: 'cancelled', missingStage: 'driver', handoverCode: null });
      expect(await wallet(client)).toBe(before + missing.total);
      expect((await http().post(`/v1/driver/missions/${missionId}/deliver`).set(driver.auth).send({ code: missing.handoverCode }).expect(409)).body.error.code).toBe('ORDER_STATE_CHANGED');
      const returns = (await http().get('/v1/driver/returns').set(driver.auth).expect(200)).body;
      expect(returns).toEqual([expect.objectContaining({ orderNumber: missing.number, shop: expect.objectContaining({ name: 'Karité & Co' }) })]);
      const shopView = (await http().get(`/v1/shops/${shopId}/orders/${missing.id}`).set(owner.auth).expect(200)).body;
      expect(shopView.delivery.returnStatus).toBe('pending');
      const notes = await ctx.query<{ user_id: string; kind: string }>(`select user_id, kind from notifications where kind in ('order.missing', 'mission.cancelled', 'order.missing_refunded')`);
      expect(notes.map((n) => n.kind).sort()).toEqual(['mission.cancelled', 'order.missing', 'order.missing_refunded']);
      await http().post(`/v1/shops/${shopId}/orders/${missing.id}/returned`).set(owner.auth).expect(200);
      expect((await http().post(`/v1/shops/${shopId}/orders/${missing.id}/returned`).set(owner.auth).expect(409)).body.error.code).toBe('NO_RETURN_PENDING');
      expect((await http().get('/v1/driver/returns').set(driver.auth).expect(200)).body).toEqual([]);
    });

    it('compte l’incident dans la confiance du livreur, ou de la boutique si le colis n’était pas parti', async () => {
      expect((await http().get('/v1/driver/trust').set(driver.auth).expect(200)).body.upheldClaims).toBe(1);
      const o = await checkout('pickup');
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
      await ageAcceptance(o.id, 120);
      const before = (await http().get(`/v1/shops/${shopId}/trust`).set(owner.auth).expect(200)).body.rejectedOrders;
      expect((await http().post(`/v1/orders/${o.id}/missing`).set(client.auth).send({}).expect(200)).body.missingStage).toBe('shop');
      expect((await http().get(`/v1/shops/${shopId}/trust`).set(owner.auth).expect(200)).body.rejectedOrders).toBe(before + 1);
    });
  });

  describe('retrait de l’argent remboursé vers Mobile Money', () => {
    it('ne laisse retirer que l’argent remboursé, pas l’argent rechargé', async () => {
      const f = (await http().get('/v1/wallet/withdrawals/funds').set(client.auth).expect(200)).body;
      const [{ refunded }] = await ctx.query<{ refunded: string }>(`select coalesce(sum(total), 0)::text as refunded from orders where missing_reported_at is not null`);
      expect(f.available).toBe(Number(refunded));
      expect(f.balance).toBeGreaterThan(f.available);
      expect(f.minPayout).toBe(200);
      expect(
        (
          await http()
            .post('/v1/wallet/withdrawals')
            .set(client.auth)
            .send({ amount: f.available + 1, method: 'mtn' })
            .expect(409)
        ).body.error.code,
      ).toBe('INSUFFICIENT_FUNDS');
      expect((await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 100, method: 'mtn' }).expect(400)).body.error.code).toBe('PAYOUT_TOO_SMALL');
    });

    it('envoie tout de suite par FedaPay, toujours vers le numéro du compte', async () => {
      const f = (await http().get('/v1/wallet/withdrawals/funds').set(client.auth).expect(200)).body;
      const before = await wallet(client);
      const w = (await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 3000, method: 'mtn', phone: '0197799999' }).expect(400)).body;
      expect(w.error.code).toBe('VALIDATION_FAILED');
      const ok = (await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 3000, method: 'mtn' }).expect(201)).body;
      expect(ok).toMatchObject({ status: 'sending', beneficiaryType: 'client', amount: 3000, phone: '+229 01 97 70 00 04' });
      const sent = [...fake.payouts.values()].at(-1)!;
      expect(sent).toMatchObject({ amount: 3000 });
      expect(JSON.stringify(sent.customer)).toContain('97700004');
      expect(await wallet(client)).toBe(before - 3000);
      expect((await http().get('/v1/wallet/withdrawals/funds').set(client.auth).expect(200)).body.available).toBe(f.available - 3000);
      expect((await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 500, method: 'mtn' }).expect(409)).body.error.code).toBe('PAYOUT_ALREADY_OPEN');
      fake.setPayout(Number(sent.id), { status: 'sent' });
      await http().post(`/v1/admin/payouts/${ok.id}/sync`).set(admin.auth).expect(200);
      expect((await http().get('/v1/wallet/withdrawals').set(client.auth).expect(200)).body[0]).toMatchObject({ status: 'sent' });
    });

    it('laisse un retrait Celtiis (ou un envoi refusé) à l’équipe', async () => {
      const c = (await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 500, method: 'celtiis' }).expect(201)).body;
      expect(c.status).toBe('requested');
      const list = (await http().get('/v1/admin/payouts').set(finance.auth).expect(200)).body;
      expect(list.find((p: { id: string }) => p.id === c.id)).toMatchObject({ beneficiaryName: 'Mariam Sanni', beneficiaryType: 'client' });
      await http().post(`/v1/wallet/withdrawals/${c.id}/cancel`).set(client.auth).expect(200);
      fake.payoutsEnabled = false;
      const r = (await http().post('/v1/wallet/withdrawals').set(client.auth).send({ amount: 400, method: 'moov' }).expect(201)).body;
      expect(r.status).toBe('requested');
      fake.payoutsEnabled = true;
      await http().post(`/v1/admin/payouts/${r.id}/reject`).set(finance.auth).send({ reason: 'Numéro à vérifier' }).expect(200);
    });
  });

  describe('facture KÓNÉCT (boutique sans e-MECeF)', () => {
    let o: Order;
    let invoiceId: string;

    it('prépare la facture à la remise et l’émet', async () => {
      o = await collected();
      const [pending] = await invoicesOf(o.id);
      expect(pending).toMatchObject({ status: 'pending', kind: 'konect', number: null });
      expect(await invoicesSvc().dispatchOnce()).toBeGreaterThanOrEqual(1);
      const [inv] = await invoicesOf(o.id);
      expect(inv).toMatchObject({ status: 'issued', kind: 'konect', type: 'FV', total: o.itemsTotal, orderNumber: o.number, buyer: { name: 'Mariam Sanni' }, seller: { name: 'Karité & Co' } });
      expect(inv.number).toMatch(/^F-\d{4}-\d{6}$/);
      expect(inv.notice).toMatch(/pas une facture normalisée/);
      invoiceId = inv.id;
      const n = await ctx.query(`select 1 from notifications where user_id = $1 and kind = 'invoice.issued'`, [client.userId]);
      expect(n.length).toBeGreaterThanOrEqual(1);
    });

    it('se partage par lien, sans le téléphone du client, et reste privée autrement', async () => {
      const inv = (await http().get(`/v1/invoices/${invoiceId}`).set(client.auth).expect(200)).body;
      await http().get(`/v1/invoices/${invoiceId}`).set(stranger.auth).expect(404);
      await http().get(`/v1/invoices/${invoiceId}`).set(owner.auth).expect(200);
      const shared = (await http().get(`/v1/invoices/shared/${inv.shareToken}`).expect(200)).body;
      expect(shared.buyer).toEqual({ name: 'Mariam Sanni' });
      expect(JSON.stringify(shared)).not.toContain('70 00 04');
      await http().get('/v1/invoices/shared/nimporte-quoi').expect(404);
      const list = (await http().get(`/v1/shops/${shopId}/invoices`).set(owner.auth).expect(200)).body;
      expect(list.some((x: { id: string }) => x.id === invoiceId)).toBe(true);
    });
  });

  describe('facture normalisée e-MECeF', () => {
    it('vérifie le jeton auprès de la DGI avant d’activer', async () => {
      const base = { emecef: true, environment: 'test', defaultTaxGroup: 'B', paymentType: 'MOBILEMONEY' };
      await http()
        .put(`/v1/shops/${shopId}/invoicing`)
        .set(stranger.auth)
        .send({ ...base, ifu: emcf.ifu, token: emcf.acceptedToken })
        .expect(404);
      expect(
        (
          await http()
            .put(`/v1/shops/${shopId}/invoicing`)
            .set(owner.auth)
            .send({ ...base, token: emcf.acceptedToken })
            .expect(400)
        ).body.error.code,
      ).toBe('IFU_REQUIRED');
      expect(
        (
          await http()
            .put(`/v1/shops/${shopId}/invoicing`)
            .set(owner.auth)
            .send({ ...base, ifu: emcf.ifu, token: 'jeton_faux_0123456789abcdef' })
            .expect(400)
        ).body.error.code,
      ).toBe('EMCF_CHECK_FAILED');
      expect(
        (
          await http()
            .put(`/v1/shops/${shopId}/invoicing`)
            .set(owner.auth)
            .send({ ...base, ifu: '0202399999999', token: emcf.acceptedToken })
            .expect(400)
        ).body.error.code,
      ).toBe('EMCF_IFU_MISMATCH');
      const ok = (
        await http()
          .put(`/v1/shops/${shopId}/invoicing`)
          .set(owner.auth)
          .send({ ...base, ifu: emcf.ifu, rccm: 'RB/COT/26 B 1234', token: emcf.acceptedToken })
          .expect(200)
      ).body;
      expect(ok).toMatchObject({ ifu: emcf.ifu, mode: 'emecef', emecef: { enabled: true, environment: 'test', hasToken: true, nim: emcf.nim } });
      expect(JSON.stringify(ok)).not.toContain(emcf.acceptedToken);
      const [row] = await ctx.query<{ emcf_token: unknown }>('select emcf_token from shop_invoicing where shop_id = $1', [shopId]);
      expect(JSON.stringify(row.emcf_token)).not.toContain(emcf.acceptedToken);
      const [log] = await ctx.query<{ metadata: unknown }>(`select metadata from audit_logs where action = 'shop.invoicing_updated' order by created_at desc limit 1`);
      expect(JSON.stringify(log.metadata)).not.toContain(emcf.acceptedToken);
      expect((await http().get(`/v1/shops/${shopId}/invoicing/tax-rates`).set(owner.auth).expect(200)).body).toMatchObject({ b: 18 });
    });

    it('certifie la facture de vente à la DGI, avec le groupe de taxe de chaque produit', async () => {
      await http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ taxGroup: 'A' }).expect(200);
      const o = await delivered();
      await invoicesSvc().dispatchOnce();
      const [inv] = await invoicesOf(o.id);
      expect(inv).toMatchObject({ status: 'issued', kind: 'emecef', test: true, emecef: { nim: emcf.nim } });
      expect(inv.emecef.codeMECeFDGI).toMatch(/^TEST-/);
      expect(inv.emecef.qrCode).toContain(emcf.nim);
      const req = emcf.requests.find((r) => r.method === 'POST' && r.path === '/api/invoice')!.body as Record<string, unknown>;
      expect(req).toMatchObject({
        ifu: emcf.ifu,
        type: 'FV',
        items: [{ price: 5000, quantity: 1, taxGroup: 'A' }],
        payment: [{ name: 'MOBILEMONEY', amount: 5000 }],
        client: { name: 'Mariam Sanni', contact: '+2290197700004' },
      });
      await http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ taxGroup: null }).expect(200);
    });

    it('n’émet jamais une facture dont le montant DGI diffère du montant payé ; la boutique relance', async () => {
      emcf.totalOffset = 900;
      const o = await collected();
      await invoicesSvc().dispatchOnce();
      const [inv] = (await http().get(`/v1/shops/${shopId}/invoices?status=failed`).set(owner.auth).expect(200)).body;
      expect(inv).toMatchObject({ orderNumber: o.number, status: 'failed' });
      expect(inv.error).toMatch(/5900 FCFA pour 5000 FCFA/);
      expect([...emcf.invoices.values()].at(-1)!.state).toBe('cancelled');
      emcf.totalOffset = 0;
      await http().post(`/v1/shops/${shopId}/invoices/${inv.id}/retry`).set(stranger.auth).expect(404);
      await http().post(`/v1/shops/${shopId}/invoices/${inv.id}/retry`).set(owner.auth).expect(200);
      await invoicesSvc().dispatchOnce();
      expect((await invoicesOf(o.id))[0]).toMatchObject({ status: 'issued', kind: 'emecef' });
    });

    it('ne recrée pas une facture dont la finalisation a pu aboutir : elle passe « à vérifier »', async () => {
      emcf.dropNext = 'confirm';
      const o = await collected();
      await invoicesSvc().dispatchOnce();
      const [waiting] = await ctx.query<{ status: string; emcf_uid: string }>('select status, emcf_uid from invoices where order_id = $1', [o.id]);
      expect(waiting.status).toBe('pending');
      expect(waiting.emcf_uid).toBeTruthy();
      await ctx.query('update invoices set next_attempt_at = now() where order_id = $1', [o.id]);
      await invoicesSvc().dispatchOnce();
      const [inv] = (await http().get('/v1/admin/invoices?status=needs_review').set(admin.auth).expect(200)).body;
      expect(inv).toMatchObject({ orderNumber: o.number, status: 'needs_review', shopName: 'Karité & Co' });
      expect([...emcf.invoices.values()].filter((i) => i.state === 'confirmed' && i.uid === waiting.emcf_uid)).toHaveLength(1);
      expect((await http().post(`/v1/shops/${shopId}/invoices/${inv.id}/retry`).set(owner.auth).expect(409)).body.error.code).toBe('INVOICE_NOT_RETRYABLE');
    });

    it('établit une facture d’avoir quand un remboursement est pris sur la boutique', async () => {
      const o = await delivered();
      await invoicesSvc().dispatchOnce();
      const [sale] = await invoicesOf(o.id);
      const c = (await http().post(`/v1/orders/${o.id}/claim`).set(client.auth).send({ reason: 'damaged', description: 'Le pot est arrivé cassé.' }).expect(201)).body;
      await http().post(`/v1/admin/claims/${c.id}/decision`).set(admin.auth).send({ outcome: 'refund', amount: o.itemsTotal, chargedTo: 'shop', note: 'Pot cassé' }).expect(200);
      await invoicesSvc().dispatchOnce();
      const all = await invoicesOf(o.id);
      const credit = all.find((i: { type: string }) => i.type === 'FA');
      expect(credit).toMatchObject({ status: 'issued', kind: 'emecef', total: o.itemsTotal, typeLabel: 'Facture d’avoir' });
      expect(credit.number).toMatch(/^AV-\d{4}-\d{6}$/);
      const fa = emcf.requests.filter((r) => r.method === 'POST' && (r.body as { type: string }).type === 'FA').at(-1)!.body as { reference: string };
      expect(fa.reference).toBe(sale.emecef.codeMECeFDGI.replace(/-/g, ''));
    });

    it('revient à la facture KÓNÉCT quand la boutique arrête l’e-MECeF', async () => {
      const off = (await http().post(`/v1/shops/${shopId}/invoicing/disable-emecef`).set(owner.auth).expect(200)).body;
      expect(off).toMatchObject({ mode: 'konect', emecef: { enabled: false, hasToken: false } });
      const o = await collected();
      await invoicesSvc().dispatchOnce();
      expect((await invoicesOf(o.id))[0]).toMatchObject({ status: 'issued', kind: 'konect' });
    });
  });

  describe('console d’administration', () => {
    let secret: string;

    it('donne les chiffres de la période et les commissions perçues', async () => {
      await http().get('/v1/admin/reports/summary').set(owner.auth).expect(403);
      const s = (await http().get('/v1/admin/reports/summary').set(finance.auth).expect(200)).body;
      expect(s.orders.completed).toBeGreaterThanOrEqual(8);
      expect(s.orders.missing).toBe(2);
      expect(s.commissions.shop).toBe(s.orders.completed * 500);
      expect(s.commissions.total).toBe(s.commissions.shop + s.commissions.driver);
      expect(s.commissions.driver).toBeGreaterThan(0);
      const byShop = (await http().get('/v1/admin/reports/commissions?group=shop').set(finance.auth).expect(200)).body;
      expect(byShop.rows[0]).toMatchObject({ label: 'Karité & Co', shopCommission: s.commissions.shop });
      const byDay = (await http().get('/v1/admin/reports/commissions?group=day').set(finance.auth).expect(200)).body;
      expect(byDay.rows.reduce((t: number, r: { total: number }) => t + r.total, 0)).toBe(s.commissions.total);
      expect((await http().get('/v1/admin/reports/summary?from=2026-12-01T00:00:00Z&to=2026-11-01T00:00:00Z').set(finance.auth).expect(400)).body.error.code).toBe('RANGE_INVALID');
    });

    it('retrouve une commande et son dossier complet', async () => {
      const [o] = await ctx.query<{ id: string; number: string }>(`select id, number from orders where missing_reported_at is not null and missing_stage = 'driver'`);
      const found = (await http().get(`/v1/admin/orders?q=${o.number}`).set(finance.auth).expect(200)).body;
      expect(found).toHaveLength(1);
      expect((await http().get('/v1/admin/orders?q=97700004&status=missing').set(admin.auth).expect(200)).body).toHaveLength(2);
      const d = (await http().get(`/v1/admin/orders/${o.id}`).set(admin.auth).expect(200)).body;
      expect(d).toMatchObject({ number: o.number, missingStage: 'driver', delivery: { returnStatus: 'returned', driver: { name: 'Rodrigue Agossou' } } });
      expect(d.ledger.map((e: { kind: string }) => e.kind)).toContain('order.missing_refund');
      expect(d.audit.map((a: { action: string }) => a.action)).toContain('order.missing_reported');
    });

    it('montre le dossier des livreurs, les produits et l’équipe', async () => {
      const list = (await http().get('/v1/admin/drivers?state=verified').set(admin.auth).expect(200)).body;
      expect(list[0]).toMatchObject({ name: 'Rodrigue Agossou', verified: true, plate: 'AB 7007 RB', homeZone: expect.any(String) });
      const d = (await http().get(`/v1/admin/drivers/${driver.userId}`).set(admin.auth).expect(200)).body;
      expect(d).toMatchObject({ payout: { method: 'mtn' }, zones: [expect.objectContaining({ code: 'cadjehoun' })], deliveries: { returnsPending: 0 } });
      expect(d.deliveries.delivered).toBeGreaterThanOrEqual(3);
      expect((await http().get('/v1/admin/products?q=karit').set(admin.auth).expect(200)).body[0]).toMatchObject({ name: 'Beurre de karité', shopName: 'Karité & Co' });
      await http().get('/v1/admin/team').set(finance.auth).expect(403);
      const team = (await http().get('/v1/admin/team').set(admin.auth).expect(200)).body;
      expect(team.map((m: { phone: string }) => m.phone).sort()).toEqual(['+229 01 97 70 00 01', '+229 01 97 70 00 02']);
    });

    it('active la double vérification avec une application d’authentification', async () => {
      await http().get('/v1/me/mfa').set(client.auth).expect(403);
      expect((await http().get('/v1/me/mfa').set(admin.auth).expect(200)).body).toMatchObject({ staff: true, enrolled: false, required: false });
      const s = (await http().post('/v1/me/mfa/setup').set(admin.auth).expect(200)).body;
      secret = s.secret;
      expect(s.otpauthUrl).toMatch(/^otpauth:\/\/totp\/K%C3%93N%C3%89CT%3A/);
      expect((await http().post('/v1/me/mfa/enable').set(admin.auth).send({ code: '000000' }).expect(400)).body.error.code).toBe('MFA_CODE_INVALID');
      await http()
        .post('/v1/me/mfa/enable')
        .set(admin.auth)
        .send({ code: totpAt(secret, currentStep()) })
        .expect(200);
      // La session qui a activé reste vérifiée.
      await http().get('/v1/admin/overview').set(admin.auth).expect(200);
      const [row] = await ctx.query<{ secret: unknown }>('select secret from staff_mfa where user_id = $1', [admin.userId]);
      expect(JSON.stringify(row.secret)).not.toContain(secret);
    });

    it('exige le code sur toute nouvelle session, et refuse de le réutiliser', async () => {
      const fresh = await ctx.login('0197700001');
      expect((await http().get('/v1/admin/overview').set(fresh.auth).expect(403)).body.error.code).toBe('MFA_REQUIRED');
      // Le même code qu'à l'activation ne repasse pas.
      expect(
        (
          await http()
            .post('/v1/me/mfa/verify')
            .set(fresh.auth)
            .send({ code: totpAt(secret, currentStep()) })
            .expect(400)
        ).body.error.code,
      ).toBe('MFA_CODE_INVALID');
      await http()
        .post('/v1/me/mfa/verify')
        .set(fresh.auth)
        .send({ code: totpAt(secret, currentStep() + 1) })
        .expect(200);
      await http().get('/v1/admin/overview').set(fresh.auth).expect(200);
      // Le renouvellement de session garde la vérification (même famille).
      const renewed = (await http().post('/v1/auth/refresh').send({ refreshToken: fresh.refreshToken }).expect(200)).body;
      await http()
        .get('/v1/admin/overview')
        .set({ Authorization: `Bearer ${renewed.accessToken}` })
        .expect(200);
    });

    it('peut rendre la double vérification obligatoire pour toute l’équipe', async () => {
      await http().put('/v1/admin/settings/security').set(finance.auth).send({ required: true, reason: 'Sécurité' }).expect(403);
      expect((await http().put('/v1/admin/settings/security').set(admin.auth).send({ required: true, reason: 'Sécurité renforcée' }).expect(200)).body).toMatchObject({
        required: true,
        enrolledCount: 1,
        staffCount: 2,
      });
      expect((await http().get('/v1/admin/payouts').set(finance.auth).expect(403)).body.error.code).toBe('MFA_SETUP_REQUIRED');
      await http().get('/v1/me/mfa').set(finance.auth).expect(200);
      await http().get('/v1/orders').set(client.auth).expect(200);
      await http().put('/v1/admin/settings/security').set(admin.auth).send({ required: false, reason: 'Retour à la normale pour le test' }).expect(200);
      await http().get('/v1/admin/payouts').set(finance.auth).expect(200);
      await http().post(`/v1/admin/users/${admin.userId}/mfa/reset`).set(admin.auth).send({ reason: 'Téléphone perdu' }).expect(200);
      const team = (await http().get('/v1/admin/team').set(admin.auth).expect(200)).body;
      expect(team.find((m: { phone: string }) => m.phone === '+229 01 97 70 00 01').mfaEnabledAt).toBeNull();
      expect(e164('0197700001')).toBe('+2290197700001');
    });
  });
});
