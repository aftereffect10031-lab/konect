import { createShop, Session, startApp, TestContext, setAccountType } from './helpers';

describe('Boutiques et équipes', () => {
  let ctx: TestContext;
  let owner: Session;
  let stranger: Session;
  let seller: Session;
  let shopId: string;

  beforeAll(async () => {
    ctx = await startApp();
    owner = await ctx.login('0197200001');
    stranger = await ctx.login('0197200002');
    seller = await ctx.login('0197200003');
  });
  afterAll(() => ctx.close());

  it('crée la boutique, donne le rôle propriétaire et un identifiant lisible', async () => {
    const shopBody = { name: 'Karité & Co', activity: 'Cosmétiques naturels', zoneCode: 'cadjehoun', phone: '01 97 11 11 11' };
    const refused = await ctx.http().post('/v1/shops').set(owner.auth).send(shopBody).expect(403);
    expect(refused.body.error.code).toBe('ACCOUNT_TYPE_MISMATCH');
    await setAccountType(ctx, owner, 'seller');
    const res = await ctx
      .http()
      .post('/v1/shops')
      .set(owner.auth)
      .send({ name: 'Karité & Co', activity: 'Cosmétiques naturels', zoneCode: 'cadjehoun', phone: '01 97 11 11 11', hours: 'Lun–Sam 8h–19h' })
      .expect(201);
    shopId = res.body.id;
    expect(res.body).toMatchObject({ slug: 'karite-et-co', myRole: 'owner', verified: false, status: 'active', phone: '+229 01 97 11 11 11', marketplaceEnabled: true });
    expect(res.body.verification.complete).toBe(false);
    expect(res.body.verification.documents.map((d: { type: string; status: string }) => [d.type, d.status])).toEqual([
      ['manager_id', 'missing'],
      ['trade_register', 'missing'],
      ['address_proof', 'missing'],
    ]);
    const second = await createShop(ctx, stranger, 'Karite et Co');
    const s2 = await ctx.http().get(`/v1/shops/${second}`).set(stranger.auth).expect(200);
    expect(s2.body.slug).toBe('karite-et-co-2');
  });

  it('écrit la création dans le journal d’audit', async () => {
    const rows = await ctx.query<{ action: string; actor_id: string }>("select action, actor_id from audit_logs where target_type = 'shop' and target_id = $1", [shopId]);
    expect(rows).toEqual([{ action: 'shop.created', actor_id: owner.userId }]);
  });

  it('cache la boutique aux personnes qui n’en font pas partie', async () => {
    await ctx.http().get(`/v1/shops/${shopId}`).set(stranger.auth).expect(404);
    await ctx.http().patch(`/v1/shops/${shopId}`).set(stranger.auth).send({ name: 'Volée' }).expect(404);
    await ctx.http().get(`/v1/shops/${shopId}/members`).set(stranger.auth).expect(404);
  });

  it('refuse une zone fermée et un numéro invalide', async () => {
    const z = await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ zoneCode: 'inconnue' }).expect(400);
    expect(z.body.error.code).toBe('ZONE_NOT_SERVED');
    const p = await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ phone: '1234' }).expect(400);
    expect(p.body.error.code).toBe('VALIDATION_FAILED');
  });

  describe('équipe', () => {
    let sellerMember: string;
    let invitedMember: string;

    it('ajoute un employé qui a déjà un compte et le prévient', async () => {
      const res = await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197200003', role: 'sales' }).expect(201);
      expect(res.body).toMatchObject({ status: 'active', role: 'sales', userId: seller.userId });
      sellerMember = res.body.id;
      const notes = await ctx.http().get('/v1/me/notifications').set(seller.auth).expect(200);
      expect(notes.body.items[0]).toMatchObject({ kind: 'shop.member_added', title: 'Vous rejoignez Karité & Co' });
      const mine = await ctx.http().get('/v1/shops/mine').set(seller.auth).expect(200);
      expect(mine.body).toEqual([expect.objectContaining({ id: shopId, myRole: 'sales' })]);
    });

    it('garde l’invitation en attente pour un numéro sans compte, puis l’active à sa première connexion', async () => {
      const res = await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197200009', role: 'preparation' }).expect(201);
      expect(res.body).toMatchObject({ status: 'invited', userId: null });
      invitedMember = res.body.id;
      const prep = await ctx.login('0197200009');
      const mine = await ctx.http().get('/v1/shops/mine').set(prep.auth).expect(200);
      expect(mine.body).toEqual([expect.objectContaining({ id: shopId, myRole: 'preparation' })]);
    });

    it('refuse un doublon et l’attribution du rôle propriétaire', async () => {
      const dup = await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '+229 01 97 20 00 03', role: 'manager' }).expect(409);
      expect(dup.body.error.code).toBe('MEMBER_EXISTS');
      await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197200008', role: 'owner' }).expect(400);
    });

    it('applique les permissions de chaque rôle', async () => {
      // Vente : lit la boutique, ne la modifie pas, ne gère pas l'équipe.
      await ctx.http().get(`/v1/shops/${shopId}`).set(seller.auth).expect(200);
      const upd = await ctx.http().patch(`/v1/shops/${shopId}`).set(seller.auth).send({ hours: '24h/24' }).expect(403);
      expect(upd.body.error.code).toBe('FORBIDDEN');
      await ctx.http().get(`/v1/shops/${shopId}/members`).set(seller.auth).expect(403);
      await ctx.http().post(`/v1/shops/${shopId}/members`).set(seller.auth).send({ phone: '0197200007', role: 'sales' }).expect(403);
      await ctx.http().get(`/v1/shops/${shopId}/documents`).set(seller.auth).expect(403);
    });

    it('protège le propriétaire contre les changements de rôle et le retrait', async () => {
      const [ownerRow] = await ctx.query<{ id: string }>("select id from shop_members where shop_id = $1 and role = 'owner'", [shopId]);
      await ctx.http().patch(`/v1/shops/${shopId}/members/${ownerRow.id}`).set(owner.auth).send({ role: 'sales' }).expect(403);
      await ctx.http().delete(`/v1/shops/${shopId}/members/${ownerRow.id}`).set(owner.auth).expect(403);
    });

    it('promeut un employé gérant : il peut alors modifier la boutique', async () => {
      await ctx.http().patch(`/v1/shops/${shopId}/members/${sellerMember}`).set(owner.auth).send({ role: 'manager' }).expect(200);
      const res = await ctx.http().patch(`/v1/shops/${shopId}`).set(seller.auth).send({ hours: 'Lun–Dim 7h–21h' }).expect(200);
      expect(res.body).toMatchObject({ hours: 'Lun–Dim 7h–21h', myRole: 'manager' });
      const members = await ctx.http().get(`/v1/shops/${shopId}/members`).set(seller.auth).expect(200);
      expect(members.body).toHaveLength(3);
      // Un gérant voit l'équipe mais ne la gère pas.
      await ctx.http().delete(`/v1/shops/${shopId}/members/${invitedMember}`).set(seller.auth).expect(403);
    });

    it('retire un employé : il perd l’accès immédiatement et peut être réinvité', async () => {
      await ctx.http().delete(`/v1/shops/${shopId}/members/${sellerMember}`).set(owner.auth).expect(204);
      await ctx.http().get(`/v1/shops/${shopId}`).set(seller.auth).expect(404);
      await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197200003', role: 'accounting' }).expect(201);
      await ctx.http().get(`/v1/shops/${shopId}`).set(seller.auth).expect(200);
      const audit = await ctx.query<{ action: string }>("select action from audit_logs where target_id = $1 and action like 'shop.member%' order by created_at", [shopId]);
      expect(audit.map((a) => a.action)).toEqual([
        'shop.member_added',
        'shop.member_added',
        'shop.member_role_changed',
        'shop.member_removed',
        'shop.member_added',
      ]);
    });
  });
});
