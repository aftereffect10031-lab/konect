import { createShop, Session, startApp, TestContext, emailFor } from './helpers';

describe('Mon compte et mes adresses', () => {
  let ctx: TestContext;
  let me: Session;
  let other: Session;

  beforeAll(async () => {
    ctx = await startApp();
    me = await ctx.login('0197100001');
    other = await ctx.login('0197100002');
  });
  afterAll(() => ctx.close());

  it('renseigne le nom et le profil devient complet', async () => {
    const bad = await ctx.http().patch('/v1/me').set(me.auth).send({ fullName: 'A' }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    const res = await ctx.http().patch('/v1/me').set(me.auth).send({ fullName: '  Mariam Sanni ' }).expect(200);
    expect(res.body).toMatchObject({ fullName: 'Mariam Sanni', accountType: 'client', profileComplete: true, roles: ['client'], shops: [], driver: null });
  });

  describe('profil du compte (client, vendeur, livreur)', () => {
    it('donne le profil client par défaut, dès la connexion', async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197100003', email: emailFor('0197100003') }).expect(202);
      const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197100003', code: ctx.lastCode('0197100003') }).expect(200);
      expect(res.body.user).toMatchObject({ accountType: 'client', profileComplete: false });
    });

    it('enregistre le profil choisi à l’inscription, avec le nom', async () => {
      const s = await ctx.login('0197100004');
      const res = await ctx.http().patch('/v1/me').set(s.auth).send({ fullName: 'Rodrigue Agossou', accountType: 'driver' }).expect(200);
      expect(res.body).toMatchObject({ fullName: 'Rodrigue Agossou', accountType: 'driver', profileComplete: true });
      const back = await ctx.http().patch('/v1/me').set(s.auth).send({ accountType: 'seller' }).expect(200);
      expect(back.body.accountType).toBe('seller');
    });

    it('refuse un profil inconnu et une demande vide', async () => {
      expect((await ctx.http().patch('/v1/me').set(me.auth).send({ accountType: 'admin' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      expect((await ctx.http().patch('/v1/me').set(me.auth).send({}).expect(400)).body.error.code).toBe('NOTHING_TO_UPDATE');
    });

    it('refuse les actions d’un autre profil', async () => {
      const seller = await ctx.login('0197100005');
      await ctx.http().patch('/v1/me').set(seller.auth).send({ accountType: 'seller' }).expect(200);
      const order = await ctx.http().post('/v1/orders').set(seller.auth).send({ checkoutId: '7d1f0c1e-5b7a-4a51-9f0e-2a4c3b1d9e10', items: [{ variantId: '7d1f0c1e-5b7a-4a51-9f0e-2a4c3b1d9e11', quantity: 1 }], fulfillment: 'pickup' }).expect(403);
      expect(order.body.error).toMatchObject({ code: 'ACCOUNT_TYPE_MISMATCH', details: { accountType: 'seller', required: 'client' } });
      expect((await ctx.http().post('/v1/wallet/deposits').set(seller.auth).send({ amount: 1000 }).expect(403)).body.error.code).toBe('ACCOUNT_TYPE_MISMATCH');
      expect((await ctx.http().post('/v1/driver/profile').set(me.auth).send({ vehicleType: 'moto', plate: 'AB 1 RB', homeZoneCode: 'fidjrosse', zones: ['fidjrosse'], payoutMethod: 'mtn', payoutNumber: '0197100001' }).expect(403)).body.error.code).toBe('ACCOUNT_TYPE_MISMATCH');
    });

    it('fige le profil une fois utilisé', async () => {
      const owner = await ctx.login('0197100006');
      await createShop(ctx, owner, 'Boutique Figée');
      const res = await ctx.http().patch('/v1/me').set(owner.auth).send({ accountType: 'client' }).expect(409);
      expect(res.body.error.code).toBe('ACCOUNT_TYPE_LOCKED');
      // Redire le même profil n'est pas un changement.
      await ctx.http().patch('/v1/me').set(owner.auth).send({ accountType: 'seller', fullName: 'Afi Houngbédji' }).expect(200);
    });
  });

  it('liste les zones et catégories publiques sans connexion', async () => {
    const zones = await ctx.http().get('/v1/zones').expect(200);
    expect(zones.body.map((z: { code: string }) => z.code)).toEqual(['abomey-calavi', 'godomey', 'fidjrosse', 'cadjehoun', 'haie-vive', 'ganhi', 'akpakpa']);
    const cats = await ctx.http().get('/v1/categories').expect(200);
    expect(cats.body).toHaveLength(6);
    expect(cats.body.at(-1)).toEqual({ code: 'autres', name: 'Autres' });
  });

  describe('adresses', () => {
    let home: string;
    let office: string;

    it('fait de la première adresse l’adresse par défaut', async () => {
      const res = await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: 'Maison', zoneCode: 'fidjrosse', details: 'Derrière la pharmacie, portail bleu' }).expect(201);
      expect(res.body.isDefault).toBe(true);
      home = res.body.id;
    });

    it('bascule l’adresse par défaut sur la nouvelle quand on le demande', async () => {
      const res = await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: 'Bureau', zoneCode: 'ganhi', details: 'Immeuble Kora, 2e étage', isDefault: true }).expect(201);
      office = res.body.id;
      const list = await ctx.http().get('/v1/me/addresses').set(me.auth).expect(200);
      expect(list.body.map((a: { id: string; isDefault: boolean }) => [a.id, a.isDefault])).toEqual([
        [office, true],
        [home, false],
      ]);
      expect(list.body[0]).toMatchObject({ zoneName: 'Ganhi', city: 'Cotonou' });
    });

    it('refuse une zone inconnue ou fermée', async () => {
      const unknown = await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: 'X', zoneCode: 'parakou', details: 'Centre-ville' }).expect(400);
      expect(unknown.body.error.code).toBe('ZONE_NOT_SERVED');
      await ctx.query("update zones set active = false where code = 'akpakpa'");
      const closed = await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: 'X', zoneCode: 'akpakpa', details: 'Marché Dantokpa' }).expect(400);
      expect(closed.body.error.code).toBe('ZONE_NOT_SERVED');
      await ctx.query("update zones set active = true where code = 'akpakpa'");
    });

    it('interdit de retirer le statut par défaut sans en choisir un autre', async () => {
      const res = await ctx.http().patch(`/v1/me/addresses/${office}`).set(me.auth).send({ isDefault: false }).expect(400);
      expect(res.body.error.code).toBe('DEFAULT_ADDRESS_REQUIRED');
    });

    it('cache les adresses des autres comptes', async () => {
      await ctx.http().patch(`/v1/me/addresses/${home}`).set(other.auth).send({ label: 'Piratée' }).expect(404);
      await ctx.http().delete(`/v1/me/addresses/${home}`).set(other.auth).expect(404);
      expect((await ctx.http().get('/v1/me/addresses').set(other.auth).expect(200)).body).toEqual([]);
    });

    it('reporte le statut par défaut quand on supprime l’adresse par défaut', async () => {
      await ctx.http().delete(`/v1/me/addresses/${office}`).set(me.auth).expect(204);
      const list = await ctx.http().get('/v1/me/addresses').set(me.auth).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ id: home, isDefault: true });
    });

    it('plafonne le carnet à 10 adresses', async () => {
      for (let i = 0; i < 9; i++) {
        await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: `A${i}`, zoneCode: 'godomey', details: 'Carrefour Godomey' }).expect(201);
      }
      const res = await ctx.http().post('/v1/me/addresses').set(me.auth).send({ label: 'Trop', zoneCode: 'godomey', details: 'Carrefour Godomey' }).expect(409);
      expect(res.body.error.code).toBe('ADDRESS_LIMIT');
    });

    it('rejette un identifiant mal formé', async () => {
      const res = await ctx.http().delete('/v1/me/addresses/pas-un-uuid').set(me.auth).expect(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    });
  });

  describe('notifications', () => {
    it('liste par pages, compte les non lues et marque comme lue', async () => {
      for (let i = 1; i <= 3; i++) {
        await ctx.query("insert into notifications (user_id, kind, title, body, created_at) values ($1, 'test', $2, 'corps', now() - ($3 || ' minutes')::interval)", [
          me.userId,
          `N${i}`,
          String(10 - i),
        ]);
      }
      const p1 = await ctx.http().get('/v1/me/notifications?limit=2').set(me.auth).expect(200);
      expect(p1.body.items.map((n: { title: string }) => n.title)).toEqual(['N3', 'N2']);
      expect(p1.body.nextCursor).toEqual(expect.any(String));
      const p2 = await ctx.http().get(`/v1/me/notifications?limit=2&cursor=${p1.body.nextCursor}`).set(me.auth).expect(200);
      expect(p2.body.items.map((n: { title: string }) => n.title)).toEqual(['N1']);
      expect(p2.body.nextCursor).toBeNull();

      expect((await ctx.http().get('/v1/me').set(me.auth).expect(200)).body.unreadNotifications).toBe(3);
      await ctx.http().post(`/v1/me/notifications/${p1.body.items[0].id}/read`).set(me.auth).expect(204);
      expect((await ctx.http().get('/v1/me').set(me.auth).expect(200)).body.unreadNotifications).toBe(2);
      await ctx.http().post(`/v1/me/notifications/${p1.body.items[1].id}/read`).set(other.auth).expect(404);
    });

    it('rejette un curseur trafiqué', async () => {
      const res = await ctx.http().get('/v1/me/notifications?cursor=nimportequoi').set(me.auth).expect(400);
      expect(res.body.error.code).toBe('INVALID_CURSOR');
    });
  });
});
