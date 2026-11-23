import { createShop, EXE, PDF, PNG, Session, startApp, TestContext, setAccountType } from './helpers';

describe('Vérification des boutiques et des livreurs', () => {
  let ctx: TestContext;
  let owner: Session;
  let stranger: Session;
  let support: Session;
  let shopId: string;

  beforeAll(async () => {
    ctx = await startApp();
    owner = await ctx.login('0197400001');
    stranger = await ctx.login('0197400002');
    support = await ctx.login('0197400003');
    await ctx.grantRole(support.userId, 'support');
    shopId = await createShop(ctx, owner, 'Wax Élégance', 'ganhi');
  });
  afterAll(() => ctx.close());

  const upload = (s: Session, docType: string, file = PDF, name = 'piece.pdf') =>
    ctx.http().post(`/v1/shops/${shopId}/documents`).set(s.auth).field('docType', docType).attach('file', file, name);
  const decide = (s: Session, id: string, body: Record<string, unknown>) => ctx.http().post(`/v1/admin/documents/${id}/decision`).set(s.auth).send(body);
  const queue = async () => (await ctx.http().get('/v1/admin/verifications').set(support.auth).expect(200)).body as { id: string; docType: string; subjectName: string; fileUrl: string }[];

  it('accepte une pièce PDF ou image et refuse le reste', async () => {
    const ok = await upload(owner, 'manager_id').expect(201);
    expect(ok.body).toMatchObject({ docType: 'manager_id', status: 'pending' });
    expect((await upload(owner, 'trade_register', EXE, 'rccm.pdf').expect(415)).body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    expect((await upload(owner, 'passport').expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    await upload(stranger, 'manager_id').expect(404);
  });

  it('garde les pièces privées : lisibles par le déposant et l’équipe de vérification seulement', async () => {
    const [doc] = await queue();
    expect(doc).toMatchObject({ docType: 'manager_id', subjectName: 'Wax Élégance' });
    await ctx.http().get(doc.fileUrl).expect(404);
    await ctx.http().get(doc.fileUrl).set(stranger.auth).expect(404);
    const mine = await ctx.http().get(doc.fileUrl).set(owner.auth).responseType('blob').expect(200);
    expect(mine.headers['cache-control']).toBe('private, no-store');
    expect(mine.headers['content-type']).toBe('application/pdf');
    await ctx.http().get(doc.fileUrl).set(support.auth).expect(200);
  });

  it('réserve la file de vérification à l’équipe', async () => {
    const res = await ctx.http().get('/v1/admin/verifications').set(owner.auth).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('exige un motif pour refuser, notifie le propriétaire, puis accepte le nouveau dépôt', async () => {
    const [doc] = await queue();
    expect((await decide(support, doc.id, { decision: 'reject' }).expect(400)).body.error.code).toBe('REASON_REQUIRED');
    const rej = await decide(support, doc.id, { decision: 'reject', reason: 'Photo floue, nom illisible' }).expect(200);
    expect(rej.body).toMatchObject({ status: 'rejected', reason: 'Photo floue, nom illisible', subjectVerified: false });
    expect((await decide(support, doc.id, { decision: 'approve' }).expect(409)).body.error.code).toBe('DOC_ALREADY_DECIDED');

    const notes = await ctx.http().get('/v1/me/notifications').set(owner.auth).expect(200);
    expect(notes.body.items[0]).toMatchObject({ kind: 'verification.rejected', body: 'Pièce d’identité du gérant : Photo floue, nom illisible' });

    const status = await ctx.http().get(`/v1/shops/${shopId}/documents`).set(owner.auth).expect(200);
    expect(status.body.documents[0]).toMatchObject({ type: 'manager_id', status: 'rejected', reason: 'Photo floue, nom illisible' });
    await upload(owner, 'manager_id', PNG, 'cni.png').expect(201);
  });

  it('ne garde que le dernier dépôt en attente dans la file', async () => {
    await upload(owner, 'trade_register').expect(201);
    await upload(owner, 'trade_register').expect(201);
    const pending = (await queue()).filter((d) => d.docType === 'trade_register');
    expect(pending).toHaveLength(1);
  });

  it('vérifie la boutique quand les trois pièces sont acceptées, et le note dans l’audit', async () => {
    await upload(owner, 'address_proof').expect(201);
    const docs = await queue();
    expect(docs.map((d) => d.docType).sort()).toEqual(['address_proof', 'manager_id', 'trade_register']);
    const results = [];
    for (const d of docs) results.push((await decide(support, d.id, { decision: 'approve' }).expect(200)).body.subjectVerified);
    expect(results).toEqual([false, false, true]);

    const shop = await ctx.http().get(`/v1/shops/${shopId}`).set(owner.auth).expect(200);
    expect(shop.body).toMatchObject({ verified: true, verification: { complete: true } });
    const notes = await ctx.http().get('/v1/me/notifications').set(owner.auth).expect(200);
    expect(notes.body.items.map((n: { kind: string }) => n.kind)).toContain('verification.complete');
    const audit = await ctx.query<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'verification.document_approved' and target_id = $1 and actor_id = $2",
      [shopId, support.userId],
    );
    expect(audit[0].n).toBe(3);
  });

  it('refuse de remplacer une pièce déjà acceptée', async () => {
    const res = await upload(owner, 'manager_id').expect(409);
    expect(res.body.error.code).toBe('DOC_ALREADY_APPROVED');
  });

  describe('livreur', () => {
    let driver: Session;

    beforeAll(async () => {
      driver = await ctx.login('0197400010');
    });

    it('exige un profil avant tout dépôt', async () => {
      const res = await ctx.http().post('/v1/driver/documents').set(driver.auth).field('docType', 'identity').attach('file', PDF, 'cni.pdf').expect(400);
      expect(res.body.error.code).toBe('DRIVER_PROFILE_REQUIRED');
    });

    it('crée le profil livreur et donne le rôle driver', async () => {
      const body = { vehicleType: 'moto', plate: 'AB 1234 RB', homeZoneCode: 'fidjrosse', zones: ['fidjrosse'], payoutMethod: 'mtn', payoutNumber: '0197400010' };
      const refused = await ctx.http().post('/v1/driver/profile').set(driver.auth).send(body).expect(403);
      expect(refused.body.error.code).toBe('ACCOUNT_TYPE_MISMATCH');
      await setAccountType(ctx, driver, 'driver');
      const bad = await ctx
        .http()
        .post('/v1/driver/profile')
        .set(driver.auth)
        .send({ vehicleType: 'moto', plate: 'ab 1234 rb', homeZoneCode: 'fidjrosse', zones: ['cadjehoun', 'mars'], payoutMethod: 'mtn', payoutNumber: '0197400010' })
        .expect(400);
      expect(bad.body.error.code).toBe('ZONE_NOT_SERVED');
      const res = await ctx
        .http()
        .post('/v1/driver/profile')
        .set(driver.auth)
        .send({ vehicleType: 'moto', plate: 'ab  1234 rb', homeZoneCode: 'fidjrosse', zones: ['cadjehoun', 'haie-vive'], payoutMethod: 'mtn', payoutNumber: '0197400010' })
        .expect(201);
      expect(res.body).toMatchObject({ plate: 'AB 1234 RB', verified: false, canReceiveMissions: false, payoutNumber: '+229 01 97 40 00 10' });
      expect(res.body.zones.map((z: { code: string }) => z.code)).toEqual(['fidjrosse', 'cadjehoun', 'haie-vive']);
      const me = await ctx.http().get('/v1/me').set(driver.auth).expect(200);
      expect(me.body.roles).toEqual(expect.arrayContaining(['client', 'driver']));
      await ctx.http().post('/v1/driver/profile').set(driver.auth).send({ vehicleType: 'moto', plate: 'X1234', homeZoneCode: 'fidjrosse', zones: ['fidjrosse'], payoutMethod: 'mtn', payoutNumber: '0197400010' }).expect(409);
    });

    it('vérifie le livreur après les quatre pièces', async () => {
      for (const t of ['identity', 'driving_licence', 'vehicle_registration', 'insurance']) {
        await ctx.http().post('/v1/driver/documents').set(driver.auth).field('docType', t).attach('file', PDF, `${t}.pdf`).expect(201);
      }
      const docs = (await ctx.http().get('/v1/admin/verifications?subjectType=driver').set(support.auth).expect(200)).body;
      expect(docs).toHaveLength(4);
      for (const d of docs) await decide(support, d.id, { decision: 'approve' }).expect(200);
      const profile = await ctx.http().get('/v1/driver/profile').set(driver.auth).expect(200);
      expect(profile.body).toMatchObject({ verified: true, canReceiveMissions: true });
    });

    it('verrouille le véhicule après vérification', async () => {
      const res = await ctx.http().patch('/v1/driver/profile').set(driver.auth).send({ plate: 'CD 9999 RB' }).expect(409);
      expect(res.body.error.code).toBe('VEHICLE_LOCKED');
      await ctx.http().patch('/v1/driver/profile').set(driver.auth).send({ plate: 'ab 1234 rb', zones: ['akpakpa'] }).expect(200);
    });

    it('prévient toujours le livreur quand son compte de versement change', async () => {
      await ctx.http().patch('/v1/driver/profile').set(driver.auth).send({ payoutMethod: 'moov', payoutNumber: '0296400010' }).expect(400);
      await ctx.http().patch('/v1/driver/profile').set(driver.auth).send({ payoutMethod: 'moov', payoutNumber: '0195400010' }).expect(200);
      const notes = await ctx.http().get('/v1/me/notifications').set(driver.auth).expect(200);
      expect(notes.body.items[0]).toMatchObject({ kind: 'security.payout_changed' });
      const audit = await ctx.query<{ n: number }>("select count(*)::int n from audit_logs where action = 'driver.payout_changed' and target_id = $1", [driver.userId]);
      expect(audit[0].n).toBe(1);
    });
  });
});
