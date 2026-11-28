import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { ConsoleMailProvider } from '../src/modules/auth/mail';
import { emailFor, startApp, TestContext } from './helpers';

/** Faux service Brevo : enregistre les e-mails reçus au lieu de les envoyer. */
class FakeBrevo {
  readonly received: { apiKey: string | undefined; body: { sender: { name: string; email: string }; to: { email: string }[]; subject: string; textContent: string; htmlContent?: string } }[] = [];
  failWith: number | null = null;
  private server!: Server;
  url = '';

  async start() {
    this.server = createServer(async (req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      if (req.method !== 'POST' || req.url !== '/v3/smtp/email') {
        res.writeHead(404).end();
        return;
      }
      if (this.failWith) {
        res.writeHead(this.failWith, { 'content-type': 'application/json' }).end(JSON.stringify({ code: 'unauthorized', message: 'Key not found' }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      this.received.push({ apiKey: req.headers['api-key'] as string | undefined, body });
      // Les aides de test lisent les codes dans cette boîte.
      ConsoleMailProvider.outbox.push({ to: body.to[0].email, subject: body.subject, text: body.textContent, at: new Date() });
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ messageId: `<${this.received.length}@brevo>` }));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v3`;
    return this;
  }

  async stop() {
    await new Promise((r) => this.server.close(r));
  }
}

describe('E-mails des codes de connexion (Brevo)', () => {
  let fake: FakeBrevo;
  let ctx: TestContext;
  let adminAuth: { Authorization: string };

  beforeAll(async () => {
    fake = await new FakeBrevo().start();
    ctx = await startApp({ BREVO_API_KEY: 'xkeysib-cle-de-depart-0123456789', EMAIL_FROM: 'connexion@konect.bj', BREVO_API_BASE: fake.url });
  });
  afterAll(async () => {
    await ctx?.close();
    await fake?.stop();
  });

  it('envoie le code par l’API Brevo, avec la clé dans l’en-tête et le code dans l’objet', async () => {
    const admin = await ctx.login('0197700002');
    await ctx.grantRole(admin.userId, 'admin');
    adminAuth = admin.auth;
    const last = fake.received.at(-1)!;
    expect(last.apiKey).toBe('xkeysib-cle-de-depart-0123456789');
    expect(last.body.sender).toEqual({ name: 'KÓNÉCT', email: 'connexion@konect.bj' });
    expect(last.body.to).toEqual([{ email: emailFor('0197700002') }]);
    expect(last.body.subject).toMatch(/^Votre code KÓNÉCT : \d{6}$/);
    expect(last.body.htmlContent).toContain(last.body.subject.slice(-6));
  });

  it('montre le réglage en service sans la clé', async () => {
    const res = await ctx.http().get('/v1/admin/settings/email').set(adminAuth).expect(200);
    expect(res.body).toEqual({ source: 'environment', provider: 'brevo', sendsRealEmail: true, from: 'connexion@konect.bj', fromName: 'KÓNÉCT', brevo: { apiKey: '••••6789' } });
  });

  it('enregistre un réglage saisi dans la console, clé chiffrée, et envoie un e-mail de test', async () => {
    const put = (body: Record<string, unknown>) =>
      ctx
        .http()
        .put('/v1/admin/settings/email')
        .set(adminAuth)
        .send({ reason: 'Compte Brevo de production', ...body });
    expect((await put({ provider: 'brevo', from: 'pas-une-adresse', brevoApiKey: 'xkeysib-nouvelle-cle-0123456789' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    await ctx.http().put('/v1/admin/settings/email').set(adminAuth).send({ reason: 'Essai sans clé' }).expect(400);
    const saved = (await put({ provider: 'brevo', from: 'Bonjour@Konect.bj', fromName: 'KONECT Bénin', brevoApiKey: 'xkeysib-nouvelle-cle-0123456789' }).expect(200)).body;
    expect(saved).toMatchObject({ source: 'console_settings', provider: 'brevo', from: 'bonjour@konect.bj', fromName: 'KONECT Bénin', brevo: { apiKey: '••••6789' } });
    const [row] = await ctx.query<{ value: unknown }>("select value from platform_settings where key = 'mail'");
    expect(JSON.stringify(row.value)).not.toContain('xkeysib-nouvelle-cle');
    // Clé gardée quand on ne la ressaisit pas.
    await put({ provider: 'brevo', from: 'bonjour@konect.bj' }).expect(200);
    const t = await ctx.http().post('/v1/admin/settings/email/test').set(adminAuth).send({ email: 'essai@exemple.bj' }).expect(200);
    expect(t.body).toEqual({ sent: true, provider: 'brevo', realEmail: true });
    expect(fake.received.at(-1)).toMatchObject({
      apiKey: 'xkeysib-nouvelle-cle-0123456789',
      body: { to: [{ email: 'essai@exemple.bj' }], sender: { email: 'bonjour@konect.bj', name: 'KONECT Bénin' } },
    });
  });

  it('ne garde pas un code qui n’a pas pu partir', async () => {
    fake.failWith = 401;
    try {
      const res = await ctx
        .http()
        .post('/v1/auth/otp/request')
        .send({ email: emailFor('0197700009') })
        .expect(502);
      expect(res.body.error).toMatchObject({ code: 'EMAIL_SEND_FAILED', details: { providerStatus: 401, providerCode: 'unauthorized' } });
      expect(await ctx.query('select 1 from otp_challenges where email = $1', [emailFor('0197700009')])).toHaveLength(0);
    } finally {
      fake.failWith = null;
    }
  });

  it('change l’adresse d’un compte depuis la console, avec un motif', async () => {
    const u = await ctx.login('0197700010');
    await ctx
      .http()
      .post(`/v1/admin/users/${u.userId}/email`)
      .set(adminAuth)
      .send({ email: emailFor('0197700002'), reason: 'Adresse perdue' })
      .expect(409);
    const r = await ctx.http().post(`/v1/admin/users/${u.userId}/email`).set(adminAuth).send({ email: 'Nouvelle@Exemple.bj', reason: 'Adresse perdue, identité vérifiée' }).expect(200);
    expect(r.body.email).toBe('nouvelle@exemple.bj');
    await ctx.http().post('/v1/auth/otp/request').send({ email: 'nouvelle@exemple.bj' }).expect(202);
    expect(fake.received.at(-1)!.body.to).toEqual([{ email: 'nouvelle@exemple.bj' }]);
    const found = (await ctx.http().get('/v1/admin/users?q=nouvelle@').set(adminAuth).expect(200)).body.items;
    expect(found.map((x: { id: string }) => x.id)).toContain(u.userId);
  });
});
