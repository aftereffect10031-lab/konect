import { createShop, Session, startApp, TestContext } from './helpers';

describe('Tarif et délais de livraison selon la distance', () => {
  let ctx: TestContext;
  let admin: Session;
  let finance: Session;
  let owner: Session;
  let client: Session;
  let shopId: string;
  const addr: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await startApp();
    admin = await ctx.login('0197800001');
    finance = await ctx.login('0197800002');
    owner = await ctx.login('0197800003');
    client = await ctx.login('0197800004');
    await ctx.grantRole(admin.userId, 'admin');
    await ctx.grantRole(finance.userId, 'finance');
    shopId = await createShop(ctx, owner, 'Boutique Cadjèhoun');
    const add = async (key: string, body: Record<string, unknown>) => {
      addr[key] = (await ctx.http().post('/v1/me/addresses').set(client.auth).send({ label: key, zoneCode: 'fidjrosse', details: 'Repère de test', ...body }).expect(201)).body.id;
    };
    await add('sansEpingle', {});
    await add('maison', { location: { latitude: 6.37, longitude: 2.43 } });
    await add('voisin', { location: { latitude: 6.3605, longitude: 2.3905 } });
    await add('loin', { location: { latitude: 6.45, longitude: 2.25 } });
    await add('parakou', { location: { latitude: 9.337, longitude: 2.63 } });
  });
  afterAll(() => ctx.close());

  const quote = (addressId: string, s: Session = client) => ctx.http().post('/v1/delivery/quote').set(s.auth).send({ shopId, addressId });

  it('refuse une épingle hors du Bénin, le plus souvent inversée', async () => {
    const res = await ctx
      .http()
      .post('/v1/me/addresses')
      .set(client.auth)
      .send({ label: 'Inversée', zoneCode: 'fidjrosse', details: 'Repère', location: { latitude: 2.43, longitude: 6.37 } })
      .expect(400);
    expect(res.body.error.code).toBe('LOCATION_OUT_OF_AREA');
    expect((await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ location: { latitude: 95, longitude: 2 } }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
  });

  it('exige la position de la boutique', async () => {
    expect((await quote(addr.maison).expect(400)).body.error.code).toBe('SHOP_LOCATION_MISSING');
    const res = await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ location: { latitude: 6.36, longitude: 2.39 } }).expect(200);
    expect(res.body.location).toEqual({ latitude: 6.36, longitude: 2.39 });
  });

  it('ne calcule rien tant qu’aucun tarif n’est fixé, et propose un tarif de départ', async () => {
    expect((await quote(addr.maison).expect(503)).body.error.code).toBe('DELIVERY_TARIFF_NOT_SET');
    const res = await ctx.http().get('/v1/admin/delivery/tariffs').set(admin.auth).expect(200);
    expect(res.body).toMatchObject({
      current: null,
      history: [],
      suggested: { baseFee: 500, includedKm: 2, perKmFee: 150, minFee: 500, maxFee: 2500, roundingStep: 50, roadFactor: 1.3, maxDistanceKm: 30 },
    });
  });

  it('réserve le tarif à l’administrateur, refuse un tarif incohérent ou rétroactif', async () => {
    const t = (await ctx.http().get('/v1/admin/delivery/tariffs').set(admin.auth)).body.suggested;
    await ctx.http().post('/v1/admin/delivery/tariffs').set(finance.auth).send({ ...t, reason: 'Lancement' }).expect(403);
    expect((await ctx.http().post('/v1/admin/delivery/tariffs').set(admin.auth).send({ ...t, minFee: 3000, reason: 'Erreur' }).expect(400)).body.error.code).toBe('TARIFF_INVALID');
    expect(
      (await ctx.http().post('/v1/admin/delivery/tariffs').set(admin.auth).send({ ...t, reason: 'Rattrapage', effectiveFrom: '2025-01-01T00:00:00Z' }).expect(400)).body.error.code,
    ).toBe('EFFECTIVE_DATE_IN_PAST');
    await ctx.http().post('/v1/admin/delivery/tariffs').set(admin.auth).send({ ...t, reason: 'Tarif de lancement, modéré' }).expect(201);
  });

  it('calcule le prix et la durée selon la distance', async () => {
    const res = await quote(addr.maison).expect(200);
    expect(res.body).toMatchObject({
      distanceKm: 5.9,
      fee: 1100,
      currency: 'XOF',
      estimatedMinutes: { preparation: 60, pickup: 10, travel: 18, total: 88 },
      shop: { id: shopId },
      address: { id: addr.maison, label: 'maison' },
    });
  });

  it('applique le plancher, le plafond et la distance maximale', async () => {
    expect((await quote(addr.voisin).expect(200)).body).toMatchObject({ fee: 500, distanceKm: 0.1 });
    expect((await quote(addr.loin).expect(200)).body).toMatchObject({ fee: 2500, distanceKm: 24 });
    const far = await quote(addr.parakou).expect(400);
    expect(far.body.error).toMatchObject({ code: 'OUT_OF_DELIVERY_RANGE', details: { maxDistanceKm: 30 } });
  });

  it('exige une épingle sur l’adresse et cache les adresses des autres', async () => {
    expect((await quote(addr.sansEpingle).expect(400)).body.error.code).toBe('ADDRESS_LOCATION_REQUIRED');
    await quote(addr.maison, owner).expect(404);
  });

  it('suit les délais réglés dans la console', async () => {
    expect((await ctx.http().get('/v1/admin/settings/delays').set(admin.auth).expect(200)).body).toEqual({
      driverInvitationSeconds: 180,
      preparationMinutes: 60,
      pickupBufferMinutes: 10,
      averageSpeedKmh: 20,
      claimWindowHours: 72,
      missingReportMinutes: 90,
    });
    await ctx
      .http()
      .put('/v1/admin/settings/delays')
      .set(admin.auth)
      .send({ driverInvitationSeconds: 180, preparationMinutes: 30, pickupBufferMinutes: 10, averageSpeedKmh: 20, claimWindowHours: 72, reason: 'Boutiques plus rapides' })
      .expect(200);
    expect((await quote(addr.maison).expect(200)).body.estimatedMinutes.total).toBe(58);
  });

  it('applique un nouveau tarif sans toucher à l’historique, que la base protège', async () => {
    const t = (await ctx.http().get('/v1/admin/delivery/tariffs').set(admin.auth)).body.suggested;
    await ctx.http().post('/v1/admin/delivery/tariffs').set(admin.auth).send({ ...t, perKmFee: 100, reason: 'Baisse pour le lancement' }).expect(201);
    expect((await quote(addr.maison).expect(200)).body.fee).toBe(900);
    const res = await ctx.http().get('/v1/admin/delivery/tariffs').set(admin.auth).expect(200);
    expect(res.body.history).toHaveLength(2);
    expect(res.body.current.perKmFee).toBe(100);
    await expect(ctx.query('update delivery_tariffs set per_km_fee = 0')).rejects.toThrow(/ajout seul/);
  });
});
