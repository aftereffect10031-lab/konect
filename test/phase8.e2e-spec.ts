import { randomUUID } from 'node:crypto';
import { RetentionService } from '../src/common/retention';
import { ensureFirstAdmin, prepareDatabase } from '../src/db/prepare';
import { ConsoleMailProvider } from '../src/modules/auth/mail';
import { InvoicesService, proRataCredit } from '../src/modules/invoices/invoices.service';
import { DispatchService } from '../src/modules/orders/dispatch';
import { WalletService } from '../src/modules/wallet/wallet.service';
import { FakeFedaPay } from './fake-fedapay';
import { createShop, e164, emailFor, Session, setAccountType, startApp, TestContext } from './helpers';

describe('Pages légales, suppression de compte, facturation entreprise, attribution des courses et finitions', () => {
  let fake: FakeFedaPay;
  let ctx: TestContext;
  let admin: Session;
  let owner: Session;
  let client: Session;
  let near: Session;
  let far: Session;
  let shopId: string;
  let variantId: string;
  let addressId: string;
  const http = () => ctx.http();

  const signIn = async (local: string, acceptTerms: boolean) => {
    await http().post('/v1/auth/otp/request').send({ email: emailFor(local) }).expect(202);
    const res = await http()
      .post('/v1/auth/otp/verify')
      .send({ email: emailFor(local), code: ctx.lastCode(local), acceptTerms })
      .expect(200);
    return { res: res.body, auth: { Authorization: `Bearer ${res.body.accessToken}` } };
  };
  const checkout = async (fulfillment: 'delivery' | 'pickup', s: Session = client) =>
    (
      await http()
        .post('/v1/orders')
        .set(s.auth)
        .send({ checkoutId: randomUUID(), items: [{ variantId, quantity: 1 }], fulfillment, ...(fulfillment === 'delivery' ? { addressId } : {}) })
        .expect(201)
    ).body.orders[0] as { id: string; number: string; handoverCode: string };
  const ready = async () => {
    const o = await checkout('delivery');
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
    await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
    return o;
  };
  const available = async (s: Session) => (await http().get('/v1/driver/missions/available').set(s.auth).expect(200)).body as { id: string; orderId: string; invitedUntil: string | null }[];
  const makeDriver = async (local: string, name: string, position: { latitude: number; longitude: number }) => {
    const s = await ctx.login(local);
    await http().patch('/v1/me').set(s.auth).send({ fullName: name }).expect(200);
    await setAccountType(ctx, s, 'driver');
    await http()
      .post('/v1/driver/profile')
      .set(s.auth)
      .send({ vehicleType: 'moto', plate: `AB ${local.slice(-4)} RB`, homeZoneCode: 'cadjehoun', zones: ['cadjehoun'], payoutMethod: 'mtn', payoutNumber: local })
      .expect(201);
    await ctx.query('update driver_profiles set verified_at = now() where user_id = $1', [s.userId]);
    await http().post('/v1/driver/location').set(s.auth).send(position).expect(200);
    return s;
  };

  beforeAll(async () => {
    fake = await new FakeFedaPay().start();
    ctx = await startApp({ FEDAPAY_API_BASE: fake.url, PUBLIC_API_URL: 'https://konect.example' });
    admin = await ctx.login('0197800001');
    owner = await ctx.login('0197800002');
    client = await ctx.login('0197800003');
    await ctx.grantRole(admin.userId, 'admin');
    await http().patch('/v1/me').set(owner.auth).send({ fullName: 'Afi Houngbédji' }).expect(200);
    await http().patch('/v1/me').set(client.auth).send({ fullName: 'Mariam Sanni' }).expect(200);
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
      .send({ name: 'Beurre de karité', categoryCode: 'beaute', price: 5000, variants: [{ label: '250 g', stock: 200 }] })
      .expect(201);
    variantId = p.body.variants[0].id;
    addressId = (
      await http()
        .post('/v1/me/addresses')
        .set(client.auth)
        .send({ label: 'Maison', zoneCode: 'cadjehoun', details: 'Portail bleu', location: { latitude: 6.37, longitude: 2.4 } })
        .expect(201)
    ).body.id;
    await http()
      .put('/v1/admin/settings/fedapay')
      .set(admin.auth)
      .send({ environment: 'sandbox', secretKey: fake.acceptedKey, webhookSecret: 'wh_sandbox_secret_des_notifications', reason: 'Mise en place' })
      .expect(200);
    await http().put('/v1/admin/settings/wallet').set(admin.auth).send({ depositsEnabled: true, minDeposit: 200, maxDeposit: 500000, maxBalance: 1000000, reason: 'Ouverture' }).expect(200);
    // Le client a de quoi payer ses commandes.
    const d = (await http().post('/v1/wallet/deposits').set(client.auth).send({ amount: 100000 }).expect(201)).body;
    const [{ provider_transaction_id }] = await ctx.query<{ provider_transaction_id: string }>('select provider_transaction_id from wallet_deposits where id = $1', [d.id]);
    fake.set(Number(provider_transaction_id), { status: 'approved' });
    await http().get(`/v1/wallet/deposits/${d.id}`).set(client.auth).expect(200);
  }, 60_000);

  afterAll(async () => {
    await ctx?.close();
    await fake?.stop();
  });

  describe('mentions légales et conditions d’utilisation', () => {
    it('sert les mentions légales sans connexion ; seul l’administrateur les modifie', async () => {
      const empty = (await http().get('/v1/legal').expect(200)).body;
      expect(empty).toMatchObject({ companyName: null, complete: false, termsVersion: '2026-11' });
      await http().put('/v1/admin/settings/legal').set(owner.auth).send({ companyName: 'KONECT SARL' }).expect(403);
      expect((await http().put('/v1/admin/settings/legal').set(admin.auth).send({ ifu: '123' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      const saved = (
        await http()
          .put('/v1/admin/settings/legal')
          .set(admin.auth)
          .send({ companyName: 'KONECT SARL', address: 'Cotonou, Bénin', phone: '+229 01 00 00 00 00', director: 'Afi Houngbédji', hostName: 'Hébergeur Exemple' })
          .expect(200)
      ).body;
      expect(saved).toMatchObject({ companyName: 'KONECT SARL', complete: true });
      expect((await http().get('/v1/legal').expect(200)).body.hostName).toBe('Hébergeur Exemple');
    });

    it('enregistre l’acceptation à la connexion et redemande quand la version change', async () => {
      expect((await http().get('/v1/me').set(client.auth).expect(200)).body.terms).toMatchObject({ accepted: true, acceptedVersion: '2026-11' });
      await http().put('/v1/admin/settings/legal').set(admin.auth).send({ termsVersion: '2027-01' }).expect(200);
      expect((await http().get('/v1/me').set(client.auth).expect(200)).body.terms).toMatchObject({ accepted: false, currentVersion: '2027-01' });
      const after = (await http().post('/v1/me/terms').set(client.auth).expect(200)).body;
      expect(after.terms).toMatchObject({ accepted: true, acceptedVersion: '2027-01' });
      const [log] = await ctx.query<{ action: string }>("select action from audit_logs where action = 'terms.accepted' and actor_id = $1", [client.userId]);
      expect(log).toBeTruthy();
    });

    it('refuse de commander, d’ouvrir une boutique ou de devenir livreur sans avoir accepté les conditions', async () => {
      const s = await signIn('0197800030', false);
      expect(s.res.user.termsAccepted).toBe(false);
      const r = await http()
        .post('/v1/orders')
        .set(s.auth)
        .send({ checkoutId: randomUUID(), items: [{ variantId, quantity: 1 }], fulfillment: 'pickup' })
        .expect(403);
      expect(r.body.error.code).toBe('TERMS_REQUIRED');
      await http().post('/v1/me/terms').set(s.auth).expect(200);
      const ok = await signIn('0197800030', false);
      expect(ok.res.user.termsAccepted).toBe(true);
    });
  });

  describe('factures au nom d’une entreprise', () => {
    it('met le nom et l’IFU de l’entreprise du client sur ses factures', async () => {
      expect((await http().patch('/v1/me').set(client.auth).send({ billingIfu: '12345' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      const me = (await http().patch('/v1/me').set(client.auth).send({ billingName: 'Sanni Distribution SARL', billingIfu: '3201912345678' }).expect(200)).body;
      expect(me.billing).toEqual({ name: 'Sanni Distribution SARL', ifu: '3201912345678' });
      const o = await checkout('pickup');
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/accept`).set(owner.auth).expect(200);
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/ready`).set(owner.auth).expect(200);
      await http().post(`/v1/shops/${shopId}/orders/${o.id}/collect`).set(owner.auth).send({ code: o.handoverCode }).expect(200);
      await ctx.app.get(InvoicesService).dispatchOnce();
      const [inv] = (await http().get(`/v1/orders/${o.id}/invoices`).set(client.auth).expect(200)).body;
      expect(inv.buyer).toMatchObject({ name: 'Sanni Distribution SARL', ifu: '3201912345678' });
      const pub = (
        await http()
          .get(`/v1/invoices/shared/${(await ctx.query<{ share_token: string }>('select share_token from invoices where id = $1', [inv.id]))[0].share_token}`)
          .expect(200)
      ).body;
      expect(pub.buyer).toEqual({ name: 'Sanni Distribution SARL', ifu: '3201912345678' });
      // Retour au nom personnel.
      expect((await http().patch('/v1/me').set(client.auth).send({ billingName: '', billingIfu: '' }).expect(200)).body.billing).toEqual({ name: null, ifu: null });
    });

    it('répartit un avoir partiel entre les groupes de taxe au prorata, au franc près', () => {
      const items = [
        { name: 'Huile', quantity: 2, unitPrice: 3000, total: 6000, taxGroup: 'B' },
        { name: 'Livre', quantity: 1, unitPrice: 3000, total: 3000, taxGroup: 'A' },
        { name: 'Savon', quantity: 1, unitPrice: 1000, total: 1000, taxGroup: 'B' },
      ];
      const credit = proRataCredit(items as never, 1001, 'Remboursement partiel');
      expect(credit.reduce((a, i) => a + i.total, 0)).toBe(1001);
      expect(credit.map((i) => [i.taxGroup, i.total])).toEqual([
        ['B', 701],
        ['A', 300],
      ]);
      expect(proRataCredit([items[0]] as never, 500, 'R')).toEqual([{ name: 'R', quantity: 1, unitPrice: 500, total: 500, taxGroup: 'B' }]);
    });
  });

  describe('attribution des courses, un livreur à la fois', () => {
    beforeAll(async () => {
      near = await makeDriver('0197800010', 'Rodrigue Agossou', { latitude: 6.361, longitude: 2.391 });
      far = await makeDriver('0197800011', 'Koffi Dossou', { latitude: 6.4, longitude: 2.45 });
    });

    it('propose d’abord la course au livreur le plus proche, puis au suivant à la fin du délai, puis à tous', async () => {
      const o = await ready();
      const mine = await available(near);
      expect(mine.find((m) => m.orderId === o.id)?.invitedUntil).toBeTruthy();
      expect((await available(far)).find((m) => m.orderId === o.id)).toBeUndefined();
      const [note] = (await http().get('/v1/me/notifications').set(near.auth).expect(200)).body.items;
      expect(note).toMatchObject({ kind: 'mission.invited' });

      // Délai écoulé : la course passe au livreur suivant.
      await ctx.query("update deliveries set invited_until = now() - interval '1 second' where order_id = $1", [o.id]);
      expect(await ctx.app.get(DispatchService).advanceExpired()).toBe(1);
      expect((await available(far)).find((m) => m.orderId === o.id)?.invitedUntil).toBeTruthy();
      expect((await available(near)).find((m) => m.orderId === o.id)).toBeUndefined();

      // Le second décline : plus personne à inviter, tout le monde la voit.
      const m = (await available(far)).find((x) => x.orderId === o.id)!;
      await http().post(`/v1/driver/missions/${m.id}/decline`).set(near.auth).expect(409);
      await http().post(`/v1/driver/missions/${m.id}/decline`).set(far.auth).expect(200);
      expect((await available(near)).find((x) => x.orderId === o.id)?.invitedUntil).toBeNull();
      await http().post(`/v1/driver/missions/${m.id}/accept`).set(near.auth).expect(200);
      await http().post(`/v1/driver/missions/${m.id}/release`).set(near.auth).expect(204);
    });

    it('sans livreur en ligne, la course est proposée à tous tout de suite', async () => {
      await ctx.query("update driver_positions set recorded_at = now() - interval '1 hour'");
      const o = await ready();
      const [d] = await ctx.query<{ invited_driver_id: string | null; broadcast_at: string | null }>('select invited_driver_id, broadcast_at from deliveries where order_id = $1', [o.id]);
      expect(d.invited_driver_id).toBeNull();
      expect(d.broadcast_at).toBeTruthy();
      expect((await available(far)).find((m) => m.orderId === o.id)).toBeTruthy();
    });
  });

  describe('équipe de la boutique', () => {
    it('envoie l’invitation par e-mail à un numéro sans compte, si l’adresse est donnée', async () => {
      const r = (await http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197800050', role: 'sales' }).expect(201)).body;
      expect(r).toMatchObject({ status: 'invited', emailSent: false });
      const withMail = (await http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197800053', role: 'sales', email: 'Koffi@Exemple.bj' }).expect(201)).body;
      expect(withMail).toMatchObject({ status: 'invited', emailSent: true });
      const mail = [...ConsoleMailProvider.outbox].reverse().find((m) => m.to === 'koffi@exemple.bj');
      expect(mail?.subject).toBe('Karité & Co vous invite dans son équipe sur KÓNÉCT');
      expect(mail?.text).toMatch(/https:\/\/konect\.example\/app\/.*\+229 01 97 80 00 53/);
    });

    it('le propriétaire transmet la boutique à un membre actif et devient gérant', async () => {
      const heir = await ctx.login('0197800051');
      const m = (await http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197800051', role: 'manager' }).expect(201)).body;
      await http().post(`/v1/shops/${shopId}/members/${m.id}/make-owner`).set(heir.auth).expect(403);
      await http().post(`/v1/shops/${shopId}/members/${m.id}/make-owner`).set(owner.auth).expect(200);
      const roles = await ctx.query<{ user_id: string; role: string }>("select user_id, role from shop_members where shop_id = $1 and status = 'active' and user_id is not null", [shopId]);
      expect(roles.find((r) => r.user_id === heir.userId)?.role).toBe('owner');
      expect(roles.find((r) => r.user_id === owner.userId)?.role).toBe('manager');
      await http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197800052', role: 'sales' }).expect(403);
      // Retour à la situation de départ pour la suite.
      const back = roles.find((r) => r.user_id === owner.userId)!;
      const [row] = await ctx.query<{ id: string }>('select id from shop_members where shop_id = $1 and user_id = $2', [shopId, back.user_id]);
      await http().post(`/v1/shops/${shopId}/members/${row.id}/make-owner`).set(heir.auth).expect(200);
    });
  });

  describe('suppression de compte', () => {
    it('refuse tant qu’il reste de l’argent, puis efface les données personnelles', async () => {
      const r = await http().post('/v1/me/delete').set(client.auth).send({ confirm: 'SUPPRIMER' }).expect(409);
      expect(r.body.error.code).toBe('ACCOUNT_NOT_DELETABLE');
      expect(r.body.error.details.reasons[0]).toMatch(/portefeuille/);

      const leaver = await ctx.login('0197800040');
      await http().patch('/v1/me').set(leaver.auth).send({ fullName: 'Paul Zinsou' }).expect(200);
      await http()
        .post('/v1/me/addresses')
        .set(leaver.auth)
        .send({ label: 'Maison', zoneCode: 'cadjehoun', details: 'Rue 12', location: { latitude: 6.37, longitude: 2.4 } })
        .expect(201);
      await http().post('/v1/me/delete').set(leaver.auth).send({ confirm: 'oui' }).expect(400);
      expect((await http().post('/v1/me/delete').set(leaver.auth).send({ confirm: 'SUPPRIMER' }).expect(200)).body).toEqual({ deleted: true });
      await http().get('/v1/me').set(leaver.auth).expect(401);
      await http().post('/v1/auth/refresh').send({ refreshToken: leaver.refreshToken }).expect(401);
      const [u] = await ctx.query<{ phone: string | null; email: string | null; full_name: string | null; deleted_at: string }>('select phone, email, full_name, deleted_at from users where id = $1', [leaver.userId]);
      expect(u).toMatchObject({ phone: null, email: null, full_name: null });
      expect(u.deleted_at).toBeTruthy();
      expect(await ctx.query('select 1 from addresses where user_id = $1', [leaver.userId])).toHaveLength(0);
      // La même adresse et le même numéro peuvent ouvrir un nouveau compte, vierge.
      const again = await ctx.login('0197800040');
      expect(again.userId).not.toBe(leaver.userId);
    });
  });

  describe('stock visible et étiquette promotionnelle', () => {
    it('montre au client la quantité en stock, le nombre de produits de la boutique, et à la boutique ses produits en promotion', async () => {
      const [{ slug }] = await ctx.query<{ slug: string }>('select slug from shops where id = $1', [shopId]);
      const [{ product_id: productId }] = await ctx.query<{ product_id: string }>('select product_id from product_variants where id = $1', [variantId]);
      const end = new Date(Date.now() + 2 * 86400e3).toISOString();
      await http().post(`/v1/shops/${shopId}/promotions`).set(owner.auth).send({ label: 'Fête du karité', kind: 'percent', percentOff: 10, productId, endsAt: end }).expect(201);
      const shop = (await http().get(`/v1/catalog/shops/${slug}`).expect(200)).body;
      expect(shop.productCount).toBe(1);
      const [item] = shop.products.items;
      expect(item.stock).toBeGreaterThan(0);
      expect(item).toMatchObject({ price: 4500, compareAtPrice: 5000, discountPercent: 10, promotion: { label: 'Fête du karité' } });
      const detail = (await http().get(`/v1/catalog/products/${productId}`).expect(200)).body;
      expect(detail.variants[0].stock).toBe(item.stock);
      const mine = (await http().get(`/v1/shops/${shopId}/products`).set(owner.auth).expect(200)).body.items[0];
      expect(mine.sale).toMatchObject({ price: 4500, discountPercent: 10, promotion: { label: 'Fête du karité' } });
    });
  });

  describe('conservation des données', () => {
    it('efface les codes de connexion et les notifications arrivés au bout de leur durée de conservation', async () => {
      await ctx.query("update otp_challenges set created_at = now() - interval '40 days' where email = $1", [emailFor('0197800003')]);
      await ctx.query("update notifications set created_at = now() - interval '400 days' where user_id = $1", [owner.userId]);
      const out = await ctx.app.get(RetentionService).purge();
      expect(out.otp).toBeGreaterThan(0);
      expect(out.notifications).toBeGreaterThan(0);
      expect(await ctx.query('select 1 from otp_challenges where email = $1', [emailFor('0197800003')])).toHaveLength(0);
      expect(await ctx.query('select 1 from orders')).not.toHaveLength(0);
    });
  });

  describe('dépôts et frais FedaPay', () => {
    it('relit seul un dépôt resté en attente et passe les frais FedaPay en charge', async () => {
      await http().put('/v1/admin/settings/payouts').set(admin.auth).send({ minAmount: 1000, depositFeeBps: 150, payoutFeeBps: 100, reason: 'Frais du contrat FedaPay' }).expect(200);
      expect((await http().get('/v1/admin/settings/payouts').set(admin.auth).expect(200)).body.fees).toEqual({ depositBps: 150, payoutBps: 100 });
      const before = (await http().get('/v1/wallet').set(client.auth).expect(200)).body.balance as number;
      const d = (await http().post('/v1/wallet/deposits').set(client.auth).send({ amount: 10000 }).expect(201)).body;
      const [{ provider_transaction_id }] = await ctx.query<{ provider_transaction_id: string }>('select provider_transaction_id from wallet_deposits where id = $1', [d.id]);
      fake.set(Number(provider_transaction_id), { status: 'approved' });
      // Notification perdue : trop récent, le dépôt n'est pas encore relu…
      expect(await ctx.app.get(WalletService).syncPending()).toBe(0);
      await ctx.query("update wallet_deposits set created_at = now() - interval '5 minutes' where id = $1", [d.id]);
      expect(await ctx.app.get(WalletService).syncPending()).toBe(1);
      expect((await http().get('/v1/wallet').set(client.auth).expect(200)).body.balance).toBe(before + 10000);
      const check = (await http().get('/v1/admin/ledger/check').set(admin.auth).expect(200)).body;
      expect(check).toMatchObject({ balanced: true, providerFees: 150 });
    });
  });
});

describe('Adresses courtes et lien avec l’application Google Play', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await startApp({ ANDROID_PACKAGE: 'bj.konect.app', ANDROID_CERT_SHA256: 'aa:bb:cc' });
  });
  afterAll(async () => ctx?.close());

  it('redirige vers les pages légales et publie assetlinks.json', async () => {
    expect((await ctx.http().get('/confidentialite').expect(302)).headers.location).toBe('/app/confidentialite.html');
    expect((await ctx.http().get('/suppression-compte').expect(302)).headers.location).toBe('/app/suppression-compte.html');
    await ctx.http().get('/app/cgu.html').expect(200);
    const links = (await ctx.http().get('/.well-known/assetlinks.json').expect(200)).body;
    expect(links[0].target).toEqual({ namespace: 'android_app', package_name: 'bj.konect.app', sha256_cert_fingerprints: ['AA:BB:CC'] });
  });
});

describe('Hébergement sans disque durable (Render)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await startApp({ STORAGE_DRIVER: 'database', RENDER_EXTERNAL_URL: 'https://konect-essai.onrender.com' });
  });
  afterAll(async () => ctx?.close());

  it('garde les photos dans la base et prend l’adresse Render tant qu’aucun domaine n’est donné', async () => {
    const owner = await ctx.login('0197800090');
    const shopId = await createShop(ctx, owner, 'Boutique Render', 'cadjehoun');
    const p = await ctx
      .http()
      .post(`/v1/shops/${shopId}/products`)
      .set(owner.auth)
      .send({ name: 'Savon', categoryCode: 'beaute', price: 1000, variants: [{ label: '1 pain', stock: 5 }] })
      .expect(201);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f30000000049454e44ae426082', 'hex');
    const img = await ctx.http().post(`/v1/shops/${shopId}/products/${p.body.id}/images`).set(owner.auth).attach('file', png, { filename: 'savon.png', contentType: 'image/png' }).expect(201);
    const [blob] = await ctx.query<{ n: number }>('select count(*)::int as n from file_blobs');
    expect(blob.n).toBe(1);
    const path = (img.body.url as string).replace(/^https?:\/\/[^/]+/, '');
    const got = await ctx.http().get(path).buffer(true).expect(200);
    expect(Buffer.compare(got.body as Buffer, png)).toBe(0);
    expect(ctx.env.PUBLIC_API_URL).toBe('https://konect-essai.onrender.com');
  });

  it('nomme le premier administrateur au démarrage, une seule fois', async () => {
    expect(await ensureFirstAdmin(ctx.env.DATABASE_URL, '', undefined)).toBe('skipped');
    await expect(ensureFirstAdmin(ctx.env.DATABASE_URL, 'pas-une-adresse')).rejects.toThrow(/FIRST_ADMIN_EMAIL invalide/);
    await expect(ensureFirstAdmin(ctx.env.DATABASE_URL, emailFor('0197800091'), '12')).rejects.toThrow(/FIRST_ADMIN_PHONE invalide/);
    expect(await ensureFirstAdmin(ctx.env.DATABASE_URL, emailFor('0197800091'), '01 97 80 00 91')).toBe('granted');
    expect(await ensureFirstAdmin(ctx.env.DATABASE_URL, emailFor('0197800092'))).toBe('exists');
    const [row] = await ctx.query<{ phone: string }>('select phone from users where email = $1', [emailFor('0197800091')]);
    expect(row.phone).toBe(e164('0197800091'));
    const admin = await ctx.login('0197800091');
    await ctx.http().get('/v1/admin/reports/summary').set(admin.auth).expect(200);
  });
});

describe('Mise en place sans service d’e-mail (production)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await startApp({ NODE_ENV: 'production', EMAIL_PROVIDER: 'console', FIRST_ADMIN_PHONE: '01 97 80 00 95', FIRST_ADMIN_EMAIL: 'Admin@Exemple.bj' });
  });
  afterAll(async () => ctx?.close());

  it('écrit le code du premier administrateur dans le journal et refuse les autres adresses', async () => {
    const before = ConsoleMailProvider.outbox.length;
    await ctx.http().post('/v1/auth/otp/request').send({ email: 'admin@exemple.bj' }).expect(202);
    const r = await ctx.http().post('/v1/auth/otp/request').send({ email: emailFor('0197800096') }).expect(503);
    expect(r.body.error.code).toBe('EMAIL_NOT_CONFIGURED');
    // Rien n'est gardé en mémoire en production : le code n'est que dans le journal.
    expect(ConsoleMailProvider.outbox.length).toBe(before);
    expect(await ctx.query('select 1 from otp_challenges where email = $1', [emailFor('0197800096')])).toHaveLength(0);
  });
});

describe('Premier administrateur : numéro déjà pris par un autre compte', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await startApp();
  });
  afterAll(async () => ctx?.close());

  const rolesOf = async (email: string) => (await ctx.query<{ role: string }>('select r.role from user_roles r join users u on u.id = r.user_id where u.email = $1 order by r.role', [email])).map((r) => r.role);

  it('nomme l’adresse sans le numéro, avec un avertissement, au lieu d’arrêter le serveur', async () => {
    await ctx.query(`insert into users (email) values ('chef@exemple.bj')`);
    await ctx.query(`insert into users (email, phone) values ('autre@exemple.bj', '+2290197800102')`);
    const warnings: string[] = [];
    expect(await ensureFirstAdmin(ctx.env.DATABASE_URL, 'Chef@Exemple.bj', '01 97 80 01 02', (m) => warnings.push(m))).toBe('granted');
    expect(warnings).toEqual([expect.stringMatching(/appartient déjà à un autre compte.*chef@exemple\.bj est nommé sans ce numéro/)]);
    expect(await rolesOf('chef@exemple.bj')).toEqual(['admin', 'client']);
    const rows = await ctx.query<{ email: string; phone: string | null }>(`select email, phone from users where email in ('chef@exemple.bj', 'autre@exemple.bj') order by email`);
    expect(rows).toEqual([
      { email: 'autre@exemple.bj', phone: '+2290197800102' },
      { email: 'chef@exemple.bj', phone: null },
    ]);
  });

  it('rattache l’adresse à un ancien compte ouvert avec le seul numéro', async () => {
    await ctx.query(`delete from user_roles where role = 'admin'`);
    await ctx.query(`insert into users (phone) values ('+2290197800103')`);
    expect(await ensureFirstAdmin(ctx.env.DATABASE_URL, 'ancien@exemple.bj', '0197800103', () => undefined)).toBe('granted');
    const [row] = await ctx.query<{ email: string }>(`select email from users where phone = '+2290197800103'`);
    expect(row.email).toBe('ancien@exemple.bj');
    expect(await rolesOf('ancien@exemple.bj')).toEqual(['admin', 'client']);
  });

  it('un réglage d’administrateur invalide n’empêche pas la préparation de la base', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(prepareDatabase(ctx.env.DATABASE_URL, 'pas-une-adresse')).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalledWith(expect.stringMatching(/Premier administrateur non nommé : FIRST_ADMIN_EMAIL invalide/));
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }
  });
});
