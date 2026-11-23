import { startApp, TestContext, emailFor } from './helpers';

describe('Connexion par code SMS', () => {
  let ctx: TestContext;
  // Limites par défaut rétablies pour ce fichier : 3 codes par fenêtre, 5 essais par code.
  beforeAll(async () => {
    ctx = await startApp({ OTP_MAX_PER_WINDOW: '3', OTP_MAX_PER_DAY: '10', OTP_MAX_PER_IP_PER_HOUR: '1000' });
  });
  afterAll(() => ctx.close());

  it('refuse un numéro qui n’est pas au format béninois à 10 chiffres', async () => {
    const res = await ctx.http().post('/v1/auth/otp/request').send({ phone: '97 12 34 56', email: emailFor('97 12 34 56') }).expect(400);
    expect(res.body.error.code).toBe('PHONE_INVALID');
  });

  it('envoie un code à 6 chiffres et ne le stocke jamais en clair', async () => {
    const res = await ctx.http().post('/v1/auth/otp/request').send({ phone: '01 97 00 00 01', email: emailFor('01 97 00 00 01') }).expect(202);
    expect(res.body).toEqual({ phone: '+229 01 97 00 00 01', email: 'u•••@exemple.bj', channel: 'email', expiresInSeconds: 300 });
    const code = ctx.lastCode('0197000001');
    expect(code).toMatch(/^\d{6}$/);
    const rows = await ctx.query<{ code_hash: string }>('select code_hash from otp_challenges where phone = $1', ['+2290197000001']);
    expect(rows).toHaveLength(1);
    expect(rows[0].code_hash).toHaveLength(64);
    expect(rows[0].code_hash).not.toContain(code);
  });

  it('crée le compte au premier passage avec le rôle client', async () => {
    const code = ctx.lastCode('0197000001');
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '+229 01 97 00 00 01', code }).expect(200);
    expect(res.body.isNewUser).toBe(true);
    expect(res.body.user.roles).toEqual(['client']);
    expect(res.body.user.profileComplete).toBe(false);
    expect(res.body.tokenType).toBe('Bearer');
    expect(res.body.expiresIn).toBe(900);
    const me = await ctx.http().get('/v1/me').set({ Authorization: `Bearer ${res.body.accessToken}` }).expect(200);
    expect(me.body.phone).toBe('+229 01 97 00 00 01');
    expect(me.body.email).toBe(emailFor('0197000001'));
  });

  it('demande une adresse e-mail à la première connexion, puis envoie toujours le code à celle du compte', async () => {
    const first = await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000020' }).expect(400);
    expect(first.body.error.code).toBe('EMAIL_REQUIRED');
    expect((await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000020', email: 'pas-une-adresse' }).expect(400)).body.error.code).toBe('EMAIL_INVALID');
    // Adresse déjà liée à un autre numéro.
    expect((await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000020', email: emailFor('0197000001') }).expect(409)).body.error.code).toBe('EMAIL_TAKEN');
    await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000020', email: '  Awa.Dossou@Exemple.BJ ' }).expect(202);
    await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000020', code: ctx.lastCode('awa.dossou@exemple.bj') }).expect(200);
    // Connexion suivante : l'adresse saisie est ignorée, le code part à celle du compte.
    const again = await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000020', email: 'pirate@exemple.bj' }).expect(202);
    expect(again.body.email).toBe('a•••@exemple.bj');
    expect(() => ctx.lastCode('pirate@exemple.bj')).toThrow();
    expect(ctx.lastCode('awa.dossou@exemple.bj')).toMatch(/^\d{6}$/);
  });

  it('refuse un code déjà utilisé', async () => {
    const code = ctx.lastCode('0197000001');
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000001', code }).expect(400);
    expect(res.body.error.code).toBe('OTP_INVALID');
  });

  it('reconnaît un compte existant à la connexion suivante', async () => {
    await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000001', email: emailFor('0197000001') }).expect(202);
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000001', code: ctx.lastCode('0197000001') }).expect(200);
    expect(res.body.isNewUser).toBe(false);
  });

  it('bloque le code après 5 essais faux, même si le bon code arrive ensuite', async () => {
    await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000002', email: emailFor('0197000002') }).expect(202);
    const good = ctx.lastCode('0197000002');
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      const r = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000002', code: bad }).expect(400);
      expect(r.body.error.details.attemptsLeft).toBe(5 - i);
    }
    const fifth = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000002', code: bad }).expect(429);
    expect(fifth.body.error.code).toBe('OTP_TOO_MANY_ATTEMPTS');
    const after = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000002', code: good }).expect(429);
    expect(after.body.error.code).toBe('OTP_TOO_MANY_ATTEMPTS');
  });

  it('refuse un code expiré', async () => {
    await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000003', email: emailFor('0197000003') }).expect(202);
    await ctx.query("update otp_challenges set expires_at = now() - interval '1 second' where phone = $1", ['+2290197000003']);
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000003', code: ctx.lastCode('0197000003') }).expect(400);
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });

  it('limite le nombre de codes demandés pour un même numéro', async () => {
    for (let i = 0; i < 3; i++) await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000004', email: emailFor('0197000004') }).expect(202);
    const res = await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000004', email: emailFor('0197000004') }).expect(429);
    expect(res.body.error.code).toBe('OTP_RATE_LIMITED');
    expect(res.body.error.details.retryAfterSeconds).toBe(900);
  });

  describe('sessions', () => {
    let refresh1: string;

    beforeAll(async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000005', email: emailFor('0197000005') }).expect(202);
      const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000005', code: ctx.lastCode('0197000005') }).expect(200);
      refresh1 = res.body.refreshToken;
    });

    it('refuse un accès sans jeton, avec un jeton illisible ou avec un jeton de renouvellement', async () => {
      expect((await ctx.http().get('/v1/me').expect(401)).body.error.code).toBe('UNAUTHENTICATED');
      expect((await ctx.http().get('/v1/me').set({ Authorization: 'Bearer abc.def.ghi' }).expect(401)).body.error.code).toBe('TOKEN_INVALID');
      expect((await ctx.http().get('/v1/me').set({ Authorization: `Bearer ${refresh1}` }).expect(401)).body.error.code).toBe('TOKEN_INVALID');
    });

    it('renouvelle la session une seule fois par jeton, et ferme toute la famille si un jeton est rejoué', async () => {
      const r2 = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: refresh1 }).expect(200);
      expect(r2.body.refreshToken).not.toBe(refresh1);
      await ctx.http().get('/v1/me').set({ Authorization: `Bearer ${r2.body.accessToken}` }).expect(200);

      const replay = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: refresh1 }).expect(401);
      expect(replay.body.error.code).toBe('TOKEN_REUSED');
      // Le jeton légitime le plus récent est révoqué lui aussi : le voleur comme la victime doivent se reconnecter.
      const after = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: r2.body.refreshToken }).expect(401);
      expect(after.body.error.code).toBe('TOKEN_REUSED');
    });

    it('ferme la session à la déconnexion', async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000006', email: emailFor('0197000006') }).expect(202);
      const s = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000006', code: ctx.lastCode('0197000006') }).expect(200);
      await ctx.http().post('/v1/auth/logout').send({ refreshToken: s.body.refreshToken }).expect(204);
      await ctx.http().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(401);
    });

    it('refuse un jeton de renouvellement expiré', async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000007', email: emailFor('0197000007') }).expect(202);
      const s = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000007', code: ctx.lastCode('0197000007') }).expect(200);
      await ctx.query("update refresh_tokens set expires_at = now() - interval '1 second' where user_id = $1", [s.body.user.id]);
      const res = await ctx.http().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken }).expect(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });
  });

  describe('accès simultanés', () => {
    it('ne compte jamais plus de 5 essais, même avec 20 essais faux envoyés en même temps', async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000008', email: emailFor('0197000008') }).expect(202);
      const good = ctx.lastCode('0197000008');
      const bad = good === '999999' ? '888888' : '999999';
      const results = await Promise.all(Array.from({ length: 20 }, () => ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000008', code: bad })));
      expect(results.filter((r) => r.status === 400)).toHaveLength(4);
      expect(results.filter((r) => r.status === 429)).toHaveLength(16);
      const [row] = await ctx.query<{ attempts: number }>('select attempts from otp_challenges where phone = $1', ['+2290197000008']);
      expect(row.attempts).toBe(5);
    });

    it('n’accepte qu’un seul renouvellement quand le même jeton est envoyé 10 fois en même temps', async () => {
      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197000009', email: emailFor('0197000009') }).expect(202);
      const s = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000009', code: ctx.lastCode('0197000009') }).expect(200);
      const results = await Promise.all(Array.from({ length: 10 }, () => ctx.http().post('/v1/auth/refresh').send({ refreshToken: s.body.refreshToken })));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 401)).toHaveLength(9);
    });
  });

  it('renvoie les erreurs de validation au format commun', async () => {
    const res = await ctx.http().post('/v1/auth/otp/verify').send({ phone: '0197000001', code: '12ab', extra: true }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details).toEqual(expect.arrayContaining(['Le code compte 6 chiffres.', 'property extra should not exist']));
  });
});
