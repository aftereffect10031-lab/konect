import { createShop, markVerified, Session, startApp, TestContext, emailFor } from './helpers';

describe('Administration', () => {
  let ctx: TestContext;
  let admin: Session;
  let support: Session;
  let finance: Session;
  let moderator: Session;
  let client: Session;
  let owner: Session;

  beforeAll(async () => {
    ctx = await startApp();
    admin = await ctx.login('0197500001');
    support = await ctx.login('0197500002');
    finance = await ctx.login('0197500003');
    moderator = await ctx.login('0197500004');
    client = await ctx.login('0197500005');
    owner = await ctx.login('0197500006');
    await ctx.grantRole(admin.userId, 'admin');
    await ctx.grantRole(support.userId, 'support');
    await ctx.grantRole(finance.userId, 'finance');
    await ctx.grantRole(moderator.userId, 'moderation');
  });
  afterAll(() => ctx.close());

  const post = (s: Session, url: string, body: Record<string, unknown> = {}) => ctx.http().post(url).set(s.auth).send(body);

  it('applique la matrice des droits', async () => {
    const cases: [Session, string, number][] = [
      [client, '/v1/admin/overview', 403],
      [finance, '/v1/admin/overview', 200],
      [finance, '/v1/admin/users', 200],
      [finance, '/v1/admin/commission-rates', 200],
      [finance, '/v1/admin/verifications', 403],
      [finance, '/v1/admin/audit-logs', 403],
      [support, '/v1/admin/verifications', 200],
      [support, '/v1/admin/commission-rates', 403],
      [support, '/v1/admin/zones', 403],
      [moderator, '/v1/admin/verifications', 403],
      [admin, '/v1/admin/audit-logs', 200],
      [admin, '/v1/admin/zones', 200],
    ];
    for (const [s, url, status] of cases) {
      const res = await ctx.http().get(url).set(s.auth);
      expect([url, res.status]).toEqual([url, status]);
    }
    await post(finance, `/v1/admin/users/${client.userId}/suspend`, { reason: 'Fraude suspectée' }).expect(403);
    await post(moderator, `/v1/admin/users/${client.userId}/suspend`, { reason: 'Fraude suspectée' }).expect(403);
    await post(support, `/v1/admin/users/${client.userId}/roles`, { role: 'admin', action: 'grant', reason: 'Promotion' }).expect(403);
  });

  describe('suspension d’un compte', () => {
    let clientRefresh: string;

    beforeAll(async () => {
      clientRefresh = client.refreshToken;
    });

    it('exige un motif', async () => {
      expect((await post(support, `/v1/admin/users/${client.userId}/suspend`, { reason: 'x' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    });

    it('coupe l’accès immédiatement, ferme les sessions et garde le motif visible', async () => {
      const res = await post(support, `/v1/admin/users/${client.userId}/suspend`, { reason: 'Signalements répétés de non-paiement' }).expect(200);
      expect(res.body).toMatchObject({ status: 'suspended', suspendedReason: 'Signalements répétés de non-paiement' });

      const blocked = await ctx.http().get('/v1/me/addresses').set(client.auth).expect(403);
      expect(blocked.body.error).toMatchObject({ code: 'ACCOUNT_SUSPENDED', details: { reason: 'Signalements répétés de non-paiement' } });
      const me = await ctx.http().get('/v1/me').set(client.auth).expect(200);
      expect(me.body).toMatchObject({ status: 'suspended', suspendedReason: 'Signalements répétés de non-paiement' });
      expect((await ctx.http().post('/v1/auth/refresh').send({ refreshToken: clientRefresh }).expect(401)).body.error.code).toBe('TOKEN_REUSED');
      expect((await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197500005', email: emailFor('0197500005') }).expect(403)).body.error.code).toBe('ACCOUNT_SUSPENDED');
      expect((await post(support, `/v1/admin/users/${client.userId}/suspend`, { reason: 'Encore une fois' }).expect(409)).body.error.code).toBe('ALREADY_SUSPENDED');
    });

    it('réactive le compte et prévient la personne', async () => {
      await post(support, `/v1/admin/users/${client.userId}/reactivate`, { reason: 'Litige réglé avec le client' }).expect(200);
      await ctx.http().get('/v1/me/addresses').set(client.auth).expect(200);
      const notes = await ctx.http().get('/v1/me/notifications').set(client.auth).expect(200);
      expect(notes.body.items[0].kind).toBe('account.reactivated');
    });

    it('interdit de se suspendre soi-même, et au support de suspendre un membre de l’équipe', async () => {
      await post(admin, `/v1/admin/users/${admin.userId}/suspend`, { reason: 'Test de sécurité' }).expect(403);
      await post(support, `/v1/admin/users/${finance.userId}/suspend`, { reason: 'Test de sécurité' }).expect(403);
      await post(support, `/v1/admin/users/00000000-0000-4000-8000-000000000000/suspend`, { reason: 'Compte inconnu' }).expect(404);
    });
  });

  describe('rôles d’équipe', () => {
    it('donne et retire un rôle, avec un motif, et applique le changement aussitôt', async () => {
      await post(admin, `/v1/admin/users/${client.userId}/roles`, { role: 'support', action: 'grant', reason: 'Renfort pour la rentrée' }).expect(200);
      await ctx.http().get('/v1/admin/verifications').set(client.auth).expect(200);
      expect((await post(admin, `/v1/admin/users/${client.userId}/roles`, { role: 'support', action: 'grant', reason: 'Doublon' }).expect(409)).body.error.code).toBe(
        'ROLE_ALREADY_GRANTED',
      );
      await post(admin, `/v1/admin/users/${client.userId}/roles`, { role: 'support', action: 'revoke', reason: 'Fin de mission' }).expect(200);
      await ctx.http().get('/v1/admin/verifications').set(client.auth).expect(403);
    });

    it('n’attribue pas les rôles gérés par le système et protège l’administrateur contre lui-même', async () => {
      await post(admin, `/v1/admin/users/${client.userId}/roles`, { role: 'driver', action: 'grant', reason: 'Raccourci' }).expect(400);
      await post(admin, `/v1/admin/users/${admin.userId}/roles`, { role: 'admin', action: 'revoke', reason: 'Départ' }).expect(403);
    });
  });

  describe('boutiques et modération', () => {
    let shopId: string;
    let productId: string;

    beforeAll(async () => {
      shopId = await createShop(ctx, owner, 'Tech Fidjrossè', 'fidjrosse');
      await markVerified(ctx, shopId);
      productId = (await post(owner, `/v1/shops/${shopId}/products`, { name: 'Chargeur USB-C 65 W', categoryCode: 'tech', price: 9000, stock: 5 }).expect(201)).body.id;
    });

    it('retire un produit du catalogue ; la boutique ne peut plus le modifier', async () => {
      await ctx.http().get(`/v1/catalog/products/${productId}`).expect(200);
      await post(support, `/v1/admin/products/${productId}/remove`, { reason: 'Contrefaçon signalée' }).expect(403);
      const res = await post(moderator, `/v1/admin/products/${productId}/remove`, { reason: 'Contrefaçon signalée' }).expect(200);
      expect(res.body).toMatchObject({ status: 'removed', removedReason: 'Contrefaçon signalée' });
      await ctx.http().get(`/v1/catalog/products/${productId}`).expect(404);
      await ctx.http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ status: 'active' }).expect(403);
      const notes = await ctx.http().get('/v1/me/notifications').set(owner.auth).expect(200);
      expect(notes.body.items[0]).toMatchObject({ kind: 'product.removed' });
      await post(moderator, `/v1/admin/products/${productId}/restore`, { reason: 'Facture fournisseur fournie' }).expect(200);
      await ctx.http().patch(`/v1/shops/${shopId}/products/${productId}`).set(owner.auth).send({ status: 'active' }).expect(200);
    });

    it('suspend la boutique : hors marketplace, lecture seule, documents encore possibles', async () => {
      await post(support, `/v1/admin/shops/${shopId}/suspend`, { reason: 'Plaintes clients en cours d’examen' }).expect(200);
      expect((await ctx.http().get('/v1/catalog/products').expect(200)).body.items).toEqual([]);
      await ctx.http().get('/v1/catalog/shops/tech-fidjrosse').expect(404);
      const shop = await ctx.http().get(`/v1/shops/${shopId}`).set(owner.auth).expect(200);
      expect(shop.body).toMatchObject({ status: 'suspended', suspendedReason: 'Plaintes clients en cours d’examen' });
      const write = await post(owner, `/v1/shops/${shopId}/products`, { name: 'Câble', categoryCode: 'tech', price: 2000 }).expect(403);
      expect(write.body.error.code).toBe('SHOP_SUSPENDED');
      await ctx.http().get(`/v1/shops/${shopId}/documents`).set(owner.auth).expect(200);

      await post(support, `/v1/admin/shops/${shopId}/reactivate`, { reason: 'Plaintes classées' }).expect(200);
      expect((await ctx.http().get('/v1/catalog/products').expect(200)).body.items).toHaveLength(1);
    });

    it('recherche les boutiques avec leurs compteurs', async () => {
      const res = await ctx.http().get('/v1/admin/shops?q=fidjro').set(finance.auth).expect(200);
      expect(res.body.items).toEqual([expect.objectContaining({ slug: 'tech-fidjrosse', verified: true, activeProducts: 1, pendingDocuments: 0 })]);
    });
  });

  describe('référentiel', () => {
    it('ouvre puis ferme une zone', async () => {
      await post(admin, '/v1/admin/zones', { code: 'porto-novo', name: 'Porto-Novo', city: 'Porto-Novo', position: 8 }).expect(201);
      expect((await post(admin, '/v1/admin/zones', { code: 'porto-novo', name: 'Doublon', city: 'Porto-Novo' }).expect(409)).body.error.code).toBe('ZONE_EXISTS');
      await post(admin, '/v1/admin/zones', { code: 'Porto Novo', name: 'Mauvais code', city: 'X' }).expect(400);
      expect((await ctx.http().get('/v1/zones').expect(200)).body.map((z: { code: string }) => z.code)).toContain('porto-novo');
      await ctx.http().patch('/v1/admin/zones/porto-novo').set(admin.auth).send({ active: false }).expect(200);
      expect((await ctx.http().get('/v1/zones').expect(200)).body.map((z: { code: string }) => z.code)).not.toContain('porto-novo');
      await ctx.http().patch('/v1/admin/zones/inconnue').set(admin.auth).send({ active: false }).expect(404);
    });

    it('crée une catégorie utilisable par les boutiques', async () => {
      await post(admin, '/v1/admin/categories', { code: 'artisanat', name: 'Artisanat', position: 6 }).expect(201);
      expect((await ctx.http().get('/v1/categories').expect(200)).body.map((c: { code: string }) => c.code)).toContain('artisanat');
    });
  });

  describe('commissions', () => {
    it('ne fixe aucun taux par défaut', async () => {
      const res = await ctx.http().get('/v1/admin/commission-rates').set(finance.auth).expect(200);
      expect(res.body).toEqual({ current: { shop: null, driver: null }, history: [] });
    });

    it('ajoute un taux avec motif, refuse un effet rétroactif, et seul l’administrateur peut le faire', async () => {
      await post(finance, '/v1/admin/commission-rates', { kind: 'shop', rateBps: 800, reason: 'Taux de lancement validé' }).expect(403);
      await post(admin, '/v1/admin/commission-rates', { kind: 'shop', rateBps: 10001, reason: 'Trop' }).expect(400);
      const past = await post(admin, '/v1/admin/commission-rates', { kind: 'shop', rateBps: 800, reason: 'Rattrapage', effectiveFrom: '2025-01-01T00:00:00Z' }).expect(400);
      expect(past.body.error.code).toBe('EFFECTIVE_DATE_IN_PAST');
      await post(admin, '/v1/admin/commission-rates', { kind: 'shop', rateBps: 800, reason: 'Taux de lancement validé' }).expect(201);
      const future = new Date(Date.now() + 7 * 86400_000).toISOString();
      await post(admin, '/v1/admin/commission-rates', { kind: 'shop', rateBps: 1000, reason: 'Hausse annoncée', effectiveFrom: future }).expect(201);
      const res = await ctx.http().get('/v1/admin/commission-rates').set(finance.auth).expect(200);
      expect(res.body.current.shop.rateBps).toBe(800);
      expect(res.body.history).toHaveLength(2);
    });
  });

  describe('tables en ajout seul', () => {
    it('refuse en base toute modification, suppression ou remise à zéro du journal et des taux', async () => {
      for (const sql of [
        'update audit_logs set reason = null',
        'delete from audit_logs',
        'truncate audit_logs',
        'update commission_rates set rate_bps = 0',
        'delete from commission_rates',
        'truncate commission_rates',
      ]) {
        await expect(ctx.query(sql)).rejects.toThrow(/ajout seul/);
      }
    });

    it('consulte le journal avec filtres et pagination', async () => {
      const res = await ctx.http().get(`/v1/admin/audit-logs?targetType=user&targetId=${client.userId}&limit=2`).set(admin.auth).expect(200);
      expect(res.body.items.map((i: { action: string }) => i.action)).toEqual(['role.revoked', 'role.granted']);
      expect(res.body.items[0].actor).toMatchObject({ id: admin.userId, phone: '+229 01 97 50 00 01' });
      const next = await ctx.http().get(`/v1/admin/audit-logs?targetType=user&targetId=${client.userId}&limit=2&cursor=${res.body.nextCursor}`).set(admin.auth).expect(200);
      expect(next.body.items.map((i: { action: string }) => i.action)).toEqual(['user.reactivated', 'user.suspended']);
    });
  });

  it('résume l’activité sur la page d’accueil de la console', async () => {
    const res = await ctx.http().get('/v1/admin/overview').set(support.auth).expect(200);
    expect(res.body).toMatchObject({ pendingDocuments: 0, suspendedUsers: 0, suspendedShops: 0, verifiedShops: 1, totalShops: 1 });
  });
});
