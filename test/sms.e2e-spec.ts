import { ConsoleSmsProvider, TwilioClientFactory, TwilioSmsProvider } from '../src/modules/auth/sms';
import { SettingsService } from '../src/common/settings.service';
import { startApp, TestContext } from './helpers';

const SID = 'AC' + 'a1'.repeat(16);
const SID2 = 'AC' + 'b2'.repeat(16);
const MG = 'MG' + 'c3'.repeat(16);

/** Faux client Twilio : enregistre les messages au lieu de les envoyer. Utilisé dans ces tests seulement. */
const sent: { sid: string; token: string; params: Record<string, string | undefined> }[] = [];
let failWith: { status: number; code: number } | null = null;
const fakeTwilio: TwilioClientFactory = (sid, token) => ({
  messages: {
    async create(params) {
      if (failWith) throw Object.assign(new Error('refus'), failWith);
      sent.push({ sid, token, params });
      // Les aides de test lisent le code dans cette boîte.
      ConsoleSmsProvider.outbox.push({ to: params.to, message: params.body, at: new Date() });
      return { sid: `SM${sent.length}` };
    },
  },
});

describe('SMS en production', () => {
  const realFactory = TwilioSmsProvider.clientFactory;
  beforeAll(() => {
    TwilioSmsProvider.clientFactory = fakeTwilio;
  });
  afterAll(() => {
    TwilioSmsProvider.clientFactory = realFactory;
  });

  it('refuse d’envoyer un code sans fournisseur réel, sans rien écrire dans le journal', async () => {
    const ctx = await startApp({ NODE_ENV: 'production' });
    try {
      const before = ConsoleSmsProvider.outbox.length;
      const res = await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197700001' }).expect(503);
      expect(res.body.error.code).toBe('SMS_NOT_CONFIGURED');
      expect(ConsoleSmsProvider.outbox.length).toBe(before);
      // Le code jamais envoyé n'existe plus et ne compte pas dans les limites.
      expect(await ctx.query('select 1 from otp_challenges')).toHaveLength(0);
    } finally {
      await ctx.close();
    }
  });

  describe('avec Twilio', () => {
    let ctx: TestContext;
    let adminAuth: { Authorization: string };

    beforeAll(async () => {
      ctx = await startApp({ NODE_ENV: 'production', SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: 'jeton-de-depart-0123456789', TWILIO_FROM: 'KONECT' });
    });
    afterAll(() => ctx.close());

    it('envoie le code par Twilio avec l’expéditeur KONECT : le premier administrateur peut se connecter', async () => {
      const admin = await ctx.login('0197700002');
      await ctx.grantRole(admin.userId, 'admin');
      adminAuth = admin.auth;
      expect(sent.at(-1)).toMatchObject({ sid: SID, token: 'jeton-de-depart-0123456789', params: { to: '+2290197700002', from: 'KONECT' } });
      expect(sent.at(-1)!.params.body).toMatch(/^KÓNÉCT : votre code est \d{6}\./);
    });

    it('montre le réglage en service sans le jeton', async () => {
      const res = await ctx.http().get('/v1/admin/settings/sms').set(adminAuth).expect(200);
      expect(res.body).toEqual({
        source: 'environment',
        provider: 'twilio',
        sendsRealSms: true,
        twilio: { accountSid: SID, authToken: '••••6789', from: 'KONECT', messagingServiceSid: null },
      });
    });

    it('valide le réglage saisi dans la console', async () => {
      const put = (body: Record<string, unknown>) => ctx.http().put('/v1/admin/settings/sms').set(adminAuth).send({ reason: 'Compte de production', ...body });
      expect((await put({ provider: 'twilio', twilioAccountSid: 'AC123' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      expect((await put({ provider: 'twilio', twilioAccountSid: SID2, twilioFrom: 'KONECT' }).expect(400)).body.error.code).toBe('TWILIO_TOKEN_REQUIRED');
      expect((await put({ provider: 'twilio', twilioAccountSid: SID2, twilioAuthToken: 'nouveau-jeton-0123456789' }).expect(400)).body.error.code).toBe('TWILIO_SENDER_REQUIRED');
      expect((await put({ provider: 'twilio', twilioAccountSid: SID2, twilioAuthToken: 'nouveau-jeton-0123456789', twilioFrom: 'NOM BEAUCOUP TROP LONG' }).expect(400)).body.error.code).toBe(
        'VALIDATION_FAILED',
      );
    });

    it('enregistre le compte chiffré ; la console prime alors sur les variables d’environnement', async () => {
      const res = await ctx
        .http()
        .put('/v1/admin/settings/sms')
        .set(adminAuth)
        .send({ provider: 'twilio', twilioAccountSid: SID2, twilioAuthToken: 'nouveau-jeton-0123456789', twilioMessagingServiceSid: MG, reason: 'Compte de production' })
        .expect(200);
      expect(res.body).toMatchObject({ source: 'console_settings', provider: 'twilio', twilio: { accountSid: SID2, authToken: '••••6789', messagingServiceSid: MG } });
      const [row] = await ctx.query<{ value: unknown }>("select value from platform_settings where key = 'sms'");
      expect(JSON.stringify(row.value)).not.toContain('nouveau-jeton');

      await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197700003' }).expect(202);
      expect(sent.at(-1)).toMatchObject({ sid: SID2, token: 'nouveau-jeton-0123456789', params: { to: '+2290197700003', messagingServiceSid: MG } });
      expect(sent.at(-1)!.params.from).toBeUndefined();

      // Changer seulement l'expéditeur garde le jeton enregistré pour ce compte.
      await ctx.http().put('/v1/admin/settings/sms').set(adminAuth).send({ provider: 'twilio', twilioAccountSid: SID2, twilioFrom: 'KONECT', reason: 'Nom enregistré' }).expect(200);
      const saved = await ctx.app.get(SettingsService).get<{ twilio: { from: string } }>('sms');
      expect(saved?.twilio.from).toBe('KONECT');
    });

    it('envoie un SMS de test et trace l’action', async () => {
      const res = await ctx.http().post('/v1/admin/settings/sms/test').set(adminAuth).send({ phone: '01 97 70 00 09' }).expect(200);
      expect(res.body).toEqual({ sent: true, provider: 'twilio', realSms: true });
      expect(sent.at(-1)!.params.to).toBe('+2290197700009');
      expect(await ctx.query("select 1 from audit_logs where action = 'settings.sms_tested'")).toHaveLength(1);
    });

    it('signale un refus de Twilio sans détail sensible, et ne laisse pas de code inutilisable', async () => {
      failWith = { status: 400, code: 21614 };
      try {
        const res = await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197700004' }).expect(502);
        expect(res.body.error).toEqual({ code: 'SMS_SEND_FAILED', message: 'L’envoi du SMS a échoué. Réessayez dans un instant.', details: { providerCode: 21614 } });
        expect(await ctx.query("select 1 from otp_challenges where phone = '+2290197700004'")).toHaveLength(0);
      } finally {
        failWith = null;
      }
    });

    it('en production, revenir au fournisseur de développement bloque aussitôt l’envoi des codes', async () => {
      await ctx.http().put('/v1/admin/settings/sms').set(adminAuth).send({ provider: 'console', reason: 'Erreur de manipulation' }).expect(200);
      expect((await ctx.http().post('/v1/auth/otp/request').send({ phone: '0197700005' }).expect(503)).body.error.code).toBe('SMS_NOT_CONFIGURED');
      const audit = await ctx.query<{ reason: string }>("select reason from audit_logs where action = 'settings.sms_updated' order by created_at");
      expect(audit.map((a) => a.reason)).toEqual(['Compte de production', 'Nom enregistré', 'Erreur de manipulation']);
    });

    it('refuse l’environnement d’essai FedaPay en production', async () => {
      const res = await ctx
        .http()
        .put('/v1/admin/settings/fedapay')
        .set(adminAuth)
        .send({ environment: 'sandbox', secretKey: 'sk_sandbox_0123456789', webhookSecret: 'wh_sandbox_0123456789', reason: 'Essai' })
        .expect(400);
      expect(res.body.error.code).toBe('SANDBOX_IN_PRODUCTION');
    });

    it('refuse tout dépôt si un réglage d’essai subsiste en production : pas d’argent fictif sur un vrai portefeuille', async () => {
      const settings = ctx.app.get(SettingsService);
      await settings.set(
        'payments.fedapay',
        {
          environment: 'sandbox',
          secretKey: settings.seal('sk_sandbox_0123456789', 'payments.fedapay.secretKey'),
          webhookSecret: settings.seal('wh_sandbox_0123456789', 'payments.fedapay.webhookSecret'),
          callbackUrl: null,
        },
        null,
      );
      const res = await ctx.http().post('/v1/wallet/deposits').set(adminAuth).send({ amount: 1000 }).expect(503);
      expect(res.body.error.code).toBe('PAYMENTS_MISCONFIGURED');
      expect((await ctx.http().get('/v1/wallet').set(adminAuth).expect(200)).body.deposits.available).toBe(false);
    });
  });
});
