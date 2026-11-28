import { createServer, Server, Socket } from 'node:net';
import { AddressInfo } from 'node:net';
import { loadEnv } from '../src/config/env';
import { ConsoleMailProvider } from '../src/modules/auth/mail';
import { emailFor, startApp, TestContext } from './helpers';

interface Received {
  user?: string;
  pass?: string;
  from: string;
  to: string[];
  data: string;
}

/** Faux serveur SMTP (comme live.smtp.mailtrap.io) : garde les messages au lieu de les remettre. */
class FakeSmtp {
  readonly received: Received[] = [];
  rejectAuth = false;
  private server!: Server;
  port = 0;

  async start() {
    this.server = createServer((sock) => this.session(sock));
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  private session(sock: Socket) {
    sock.setEncoding('utf8');
    const w = (line: string) => sock.write(`${line}\r\n`);
    let buf = '';
    let inData = false;
    let auth: { user?: string; pass?: string } = {};
    let mail: { from: string; to: string[] } = { from: '', to: [] };
    const plain = (b64: string) => {
      const [, user, pass] = Buffer.from(b64, 'base64').toString('utf8').split('\0');
      if (this.rejectAuth) return w('535 5.7.8 Authentication failed');
      auth = { user, pass };
      w('235 2.7.0 Authentication successful');
    };
    let awaitingPlain = false;
    w('220 faux-smtp ESMTP');
    sock.on('data', (chunk: string) => {
      buf += chunk;
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          this.received.push({ ...auth, ...mail, data });
          // Les aides de test lisent les codes dans cette boîte.
          const code = /^Subject:.*?(\d{6})/m.exec(data)?.[1] ?? '';
          ConsoleMailProvider.outbox.push({ to: mail.to[0], subject: `Votre code KÓNÉCT : ${code}`, text: code, at: new Date() });
          mail = { from: '', to: [] };
          w('250 2.0.0 Ok: queued');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const cmd = line.toUpperCase();
        if (awaitingPlain) {
          awaitingPlain = false;
          plain(line);
        } else if (cmd.startsWith('EHLO')) sock.write('250-faux-smtp\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n');
        else if (cmd.startsWith('HELO')) w('250 faux-smtp');
        else if (cmd.startsWith('AUTH PLAIN ')) plain(line.slice(11));
        else if (cmd === 'AUTH PLAIN') {
          awaitingPlain = true;
          w('334 ');
        } else if (cmd.startsWith('MAIL FROM:')) {
          mail.from = /<([^>]*)>/.exec(line)?.[1] ?? '';
          w('250 2.1.0 Ok');
        } else if (cmd.startsWith('RCPT TO:')) {
          mail.to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
          w('250 2.1.5 Ok');
        } else if (cmd === 'DATA') {
          inData = true;
          w('354 End data with <CR><LF>.<CR><LF>');
        } else if (cmd === 'QUIT') {
          w('221 2.0.0 Bye');
          sock.end();
          return;
        } else w('250 Ok');
      }
    });
    sock.on('error', () => undefined);
  }

  async stop() {
    await new Promise((r) => this.server.close(r));
  }
}

const baseEnv = { DATABASE_URL: 'postgres://x/y', JWT_SECRET: 'x'.repeat(32), OTP_PEPPER: 'x'.repeat(32), SETTINGS_ENCRYPTION_KEY: 'x'.repeat(32) };

describe('E-mails par serveur SMTP (Mailtrap et autres)', () => {
  let fake: FakeSmtp;
  let ctx: TestContext;
  let adminAuth: { Authorization: string };

  beforeAll(async () => {
    fake = await new FakeSmtp().start();
    ctx = await startApp({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(fake.port), SMTP_USER: 'api', SMTP_PASSWORD: 'jeton-mailtrap-0123456789', EMAIL_FROM: 'connexion@konect.bj' });
  });
  afterAll(async () => {
    await ctx?.close();
    await fake?.stop();
  });

  it('choisit SMTP dès que SMTP_HOST est donné, et vérifie les réglages', () => {
    expect(loadEnv({ ...baseEnv, SMTP_HOST: 'live.smtp.mailtrap.io', EMAIL_FROM: 'a@b.bj', SMTP_USER: 'api', SMTP_PASSWORD: 'j' })).toMatchObject({ EMAIL_PROVIDER: 'smtp', SMTP_PORT: 587 });
    expect(loadEnv({ ...baseEnv, SMTP_HOST: 'h', EMAIL_FROM: 'a@b.bj', BREVO_API_KEY: 'k' }).EMAIL_PROVIDER).toBe('brevo');
    expect(() => loadEnv({ ...baseEnv, SMTP_HOST: 'live.smtp.mailtrap.io' })).toThrow(/SMTP_HOST et EMAIL_FROM sont obligatoires/);
    expect(() => loadEnv({ ...baseEnv, SMTP_HOST: 'h', EMAIL_FROM: 'a@b.bj', SMTP_USER: 'api' })).toThrow(/SMTP_USER et SMTP_PASSWORD vont ensemble/);
    expect(loadEnv({ ...baseEnv, SMTP_HOST: 'h', EMAIL_FROM: 'a@b.bj', SMTP_PORT: '465', SMTP_SECURE: 'true' })).toMatchObject({ SMTP_PORT: 465, SMTP_SECURE: true });
  });

  it('envoie le code par le serveur SMTP, avec l’identifiant, le jeton et l’adresse d’expédition', async () => {
    const admin = await ctx.login('0197700010');
    await ctx.grantRole(admin.userId, 'admin');
    adminAuth = admin.auth;
    const last = fake.received.at(-1)!;
    expect(last).toMatchObject({ user: 'api', pass: 'jeton-mailtrap-0123456789', from: 'connexion@konect.bj', to: [emailFor('0197700010')] });
    expect(last.data).toMatch(/^From: .*<connexion@konect\.bj>/m);
    expect(last.data).toMatch(/^Subject: .*\d{6}/m);
  });

  it('montre le serveur en service à la console, sans le mot de passe', async () => {
    const res = await ctx.http().get('/v1/admin/settings/email').set(adminAuth).expect(200);
    expect(res.body).toEqual({
      source: 'environment',
      provider: 'smtp',
      sendsRealEmail: true,
      from: 'connexion@konect.bj',
      fromName: 'KÓNÉCT',
      brevo: null,
      smtp: { host: '127.0.0.1', port: fake.port, user: 'api' },
    });
    expect(JSON.stringify(res.body)).not.toContain('jeton-mailtrap');
  });

  it('identifiant refusé par le serveur : erreur claire, rien n’est gardé', async () => {
    fake.rejectAuth = true;
    try {
      const res = await ctx.http().post('/v1/auth/otp/request').send({ email: 'refus@exemple.bj' }).expect(502);
      expect(res.body.error.code).toBe('EMAIL_SEND_FAILED');
      expect(await ctx.query(`select 1 from otp_challenges where email = 'refus@exemple.bj'`)).toHaveLength(0);
    } finally {
      fake.rejectAuth = false;
    }
  });

  it('serveur injoignable : erreur claire au lieu d’une attente sans fin', async () => {
    const closed = await new FakeSmtp().start();
    await closed.stop();
    const other = await startApp({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(closed.port), EMAIL_FROM: 'connexion@konect.bj' });
    try {
      const res = await other.http().post('/v1/auth/otp/request').send({ email: 'perdu@exemple.bj' }).expect(502);
      expect(res.body.error.code).toBe('EMAIL_SEND_FAILED');
    } finally {
      await other.close();
    }
  });
});
