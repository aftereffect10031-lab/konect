import { FakeFedaPay } from './fake-fedapay';
import { Session, startApp, TestContext } from './helpers';

const SECRET = 'sk_sandbox_cle_de_test_0123456789';
const WH = 'wh_sandbox_secret_des_notifications';

describe('Portefeuille et dépôts FedaPay', () => {
  let ctx: TestContext;
  let fake: FakeFedaPay;
  let admin: Session;
  let finance: Session;
  let support: Session;
  let client: Session;

  beforeAll(async () => {
    fake = await new FakeFedaPay().start();
    ctx = await startApp({ FEDAPAY_API_BASE: fake.url, PUBLIC_API_URL: 'https://api.konect.example' });
    admin = await ctx.login('0197600001');
    finance = await ctx.login('0197600002');
    support = await ctx.login('0197600003');
    client = await ctx.login('0197600004');
    await ctx.grantRole(admin.userId, 'admin');
    await ctx.grantRole(finance.userId, 'finance');
    await ctx.grantRole(support.userId, 'support');
  });
  afterAll(async () => {
    await ctx.close();
    await fake.stop();
  });

  const deposit = (amount: number, s: Session = client) => ctx.http().post('/v1/wallet/deposits').set(s.auth).send({ amount });
  const hook = (body: string, header?: string) => {
    const r = ctx.http().post('/v1/webhooks/fedapay').set('Content-Type', 'application/json');
    return (header ? r.set('X-FEDAPAY-SIGNATURE', header) : r).send(body);
  };
  const txIdOf = async (depositId: string) =>
    Number((await ctx.query<{ provider_transaction_id: string }>('select provider_transaction_id from wallet_deposits where id = $1', [depositId]))[0].provider_transaction_id);
  const balance = async (s: Session = client) => (await ctx.http().get('/v1/wallet').set(s.auth).expect(200)).body.balance as number;

  it('refuse les dépôts tant que FedaPay n’est pas configuré', async () => {
    const w = await ctx.http().get('/v1/wallet').set(client.auth).expect(200);
    expect(w.body).toMatchObject({ balance: 0, currency: 'XOF', deposits: { available: false } });
    expect((await deposit(5000).expect(503)).body.error.code).toBe('PAYMENTS_NOT_CONFIGURED');
  });

  describe('réglage FedaPay dans la console', () => {
    const put = (body: Record<string, unknown>, s: Session = admin) => ctx.http().put('/v1/admin/settings/fedapay').set(s.auth).send(body);

    it('réserve le réglage à l’administrateur et exige les secrets', async () => {
      await put({ environment: 'sandbox', secretKey: SECRET, webhookSecret: WH, reason: 'Mise en place' }, finance).expect(403);
      expect((await put({ environment: 'sandbox', reason: 'Mise en place' }).expect(400)).body.error.code).toBe('SECRET_KEY_REQUIRED');
      expect((await put({ environment: 'live', secretKey: SECRET, webhookSecret: WH, reason: 'Mise en place' }).expect(400)).body.error.code).toBe('SECRET_KEY_ENVIRONMENT');
    });

    it('enregistre les clés chiffrées et ne les renvoie jamais', async () => {
      const res = await put({ environment: 'sandbox', secretKey: SECRET, webhookSecret: WH, callbackUrl: 'https://konect.example/retour', reason: 'Mise en place du bac à sable' }).expect(200);
      expect(res.body).toMatchObject({
        configured: true,
        environment: 'sandbox',
        secretKey: '••••6789',
        webhookUrl: 'https://api.konect.example/v1/webhooks/fedapay',
        acceptsDeposits: true,
      });
      expect(JSON.stringify(res.body)).not.toContain('cle_de_test');
      const [row] = await ctx.query<{ value: unknown }>("select value from platform_settings where key = 'payments.fedapay'");
      expect(JSON.stringify(row.value)).not.toContain('cle_de_test');
      expect(JSON.stringify(row.value)).not.toContain('secret_des_notifications');
      // Changer l'adresse de retour seule garde les secrets.
      await put({ environment: 'sandbox', callbackUrl: null, reason: 'Retour géré par l’application' }).expect(200);
    });

    it('vérifie la clé auprès de FedaPay', async () => {
      expect((await ctx.http().post('/v1/admin/settings/fedapay/test').set(admin.auth).expect(200)).body).toEqual({ ok: true, environment: 'sandbox' });
      fake.acceptedKey = 'autre';
      expect((await ctx.http().post('/v1/admin/settings/fedapay/test').set(admin.auth).expect(200)).body).toMatchObject({ ok: false, providerStatus: 401 });
      fake.acceptedKey = SECRET;
    });
  });

  describe('dépôt', () => {
    let first: string;
    let firstTx: number;

    it('applique les limites de montant', async () => {
      expect((await deposit(100).expect(400)).body.error.code).toBe('DEPOSIT_AMOUNT_OUT_OF_RANGE');
      expect((await deposit(200_001).expect(400)).body.error.code).toBe('DEPOSIT_AMOUNT_OUT_OF_RANGE');
      expect((await deposit(1500.5).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    });

    it('crée la transaction FedaPay et renvoie le lien de paiement', async () => {
      const res = await deposit(5000).expect(201);
      expect(res.body).toMatchObject({ amount: 5000, status: 'pending', paymentUrl: expect.stringMatching(/^https:\/\/sandbox-process\.fedapay\.com\/tok_\d+$/) });
      first = res.body.id;
      firstTx = await txIdOf(first);
      const sent = fake.requests.find((r) => r.method === 'POST' && r.path === '/v1/transactions')!;
      expect(sent.body).toMatchObject({ amount: 5000, currency: { iso: 'XOF' }, custom_metadata: { deposit_id: first } });
      expect(sent.auth).toBe(`Bearer ${SECRET}`);
    });

    it('rejette une notification mal signée et la garde pour enquête', async () => {
      const { body } = FakeFedaPay.webhook(WH, 'transaction.approved', firstTx);
      const forged = FakeFedaPay.webhook('wh_pirate', 'transaction.approved', firstTx);
      await hook(body, forged.header).expect(400);
      await hook(body).expect(400);
      const rows = await ctx.query<{ outcome: string; signature_valid: boolean }>('select outcome, signature_valid from payment_webhook_events order by created_at');
      expect(rows).toEqual([
        { outcome: 'rejected_signature', signature_valid: false },
        { outcome: 'rejected_signature', signature_valid: false },
      ]);
      expect(await balance()).toBe(0);
    });

    it('ne crédite pas sur la seule foi d’une notification : FedaPay est relu', async () => {
      // La notification dit « approved », mais FedaPay répond encore « pending ».
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', firstTx);
      expect((await hook(body, header).expect(200)).body).toEqual({ received: true, outcome: 'deposit_pending' });
      expect(await balance()).toBe(0);
    });

    it('crédite une seule fois quand FedaPay confirme, même si la notification est rejouée', async () => {
      fake.set(firstTx, { status: 'approved' });
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', firstTx);
      expect((await hook(body, header).expect(200)).body.outcome).toBe('deposit_succeeded');
      await hook(body, header).expect(200);
      expect(await balance()).toBe(5000);
      const d = await ctx.http().get(`/v1/wallet/deposits/${first}`).set(client.auth).expect(200);
      expect(d.body).toMatchObject({ status: 'succeeded', paymentUrl: null });
      const notes = await ctx.http().get('/v1/me/notifications').set(client.auth).expect(200);
      expect(notes.body.items[0]).toMatchObject({ kind: 'wallet.deposit_succeeded', body: '5000 FCFA ont été ajoutés à votre portefeuille.' });
      const history = await ctx.http().get('/v1/wallet/history').set(client.auth).expect(200);
      expect(history.body.items).toEqual([expect.objectContaining({ amount: 5000, kind: 'wallet.deposit', reference: first })]);
    });

    it('crédite une seule fois avec 8 notifications simultanées', async () => {
      const id = (await deposit(3000).expect(201)).body.id;
      const tx = await txIdOf(id);
      fake.set(tx, { status: 'transferred' });
      const results = await Promise.all(Array.from({ length: 8 }, () => {
        const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', tx);
        return hook(body, header);
      }));
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(await balance()).toBe(8000);
      const [{ n }] = await ctx.query<{ n: number }>("select count(*)::int n from ledger_entries where kind = 'wallet.deposit' and reference = $1", [id]);
      expect(n).toBe(1);
    });

    it('vérifie l’état chez FedaPay quand la personne revient avant la notification', async () => {
      const id = (await deposit(2000).expect(201)).body.id;
      fake.set(await txIdOf(id), { status: 'approved' });
      expect((await ctx.http().get(`/v1/wallet/deposits/${id}`).set(client.auth).expect(200)).body.status).toBe('succeeded');
      expect(await balance()).toBe(10000);
      await ctx.http().get(`/v1/wallet/deposits/${id}`).set(admin.auth).expect(404);
    });

    it('refuse un montant différent de celui demandé, et le signale', async () => {
      const id = (await deposit(4000).expect(201)).body.id;
      const tx = await txIdOf(id);
      fake.set(tx, { status: 'approved', amount: 400 });
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', tx);
      expect((await hook(body, header).expect(200)).body.outcome).toBe('deposit_failed');
      expect((await ctx.http().get(`/v1/wallet/deposits/${id}`).set(client.auth).expect(200)).body).toMatchObject({ status: 'failed', failureReason: 'AMOUNT_MISMATCH' });
      expect(await balance()).toBe(10000);
      const audit = await ctx.query("select 1 from audit_logs where action = 'wallet.deposit_amount_mismatch' and target_id = $1", [id]);
      expect(audit).toHaveLength(1);
    });

    it('clôt un paiement refusé et prévient la personne', async () => {
      const id = (await deposit(1000).expect(201)).body.id;
      const tx = await txIdOf(id);
      fake.set(tx, { status: 'declined' });
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.declined', tx);
      await hook(body, header).expect(200);
      expect((await ctx.http().get(`/v1/wallet/deposits/${id}`).set(client.auth).expect(200)).body).toMatchObject({ status: 'failed', failureReason: 'PROVIDER_DECLINED' });
      const notes = await ctx.http().get('/v1/me/notifications').set(client.auth).expect(200);
      expect(notes.body.items[0].kind).toBe('wallet.deposit_failed');
    });

    it('demande à FedaPay de renvoyer la notification s’il ne répond pas à la relecture', async () => {
      const id = (await deposit(1000).expect(201)).body.id;
      const tx = await txIdOf(id);
      fake.failReads = 500;
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', tx);
      expect((await hook(body, header).expect(503)).body.outcome).toBe('provider_unreachable');
      fake.failReads = null;
      fake.set(tx, { status: 'approved' });
      await hook(body, header).expect(200);
      expect(await balance()).toBe(11000);
    });

    it('ignore sans erreur une transaction inconnue', async () => {
      const { body, header } = FakeFedaPay.webhook(WH, 'transaction.approved', 999999);
      expect((await hook(body, header).expect(200)).body.outcome).toBe('unknown_transaction');
    });

    it('ne prélève rien si FedaPay refuse la création', async () => {
      fake.failNext = 500;
      expect((await deposit(1000).expect(502)).body.error.code).toBe('PAYMENT_PROVIDER_ERROR');
      const [last] = await ctx.query<{ status: string; failure_reason: string }>('select status, failure_reason from wallet_deposits order by created_at desc limit 1');
      expect(last).toEqual({ status: 'failed', failure_reason: 'PROVIDER_ERROR_500' });
    });

    it('applique le solde maximum fixé dans la console', async () => {
      await ctx.http().put('/v1/admin/settings/wallet').set(admin.auth).send({ depositsEnabled: true, minDeposit: 200, maxDeposit: 5000, maxBalance: 4000, reason: 'Incohérent' }).expect(400);
      await ctx.http().put('/v1/admin/settings/wallet').set(admin.auth).send({ depositsEnabled: true, minDeposit: 200, maxDeposit: 5000, maxBalance: 12000, reason: 'Plafond prudent au lancement' }).expect(200);
      expect((await deposit(1500).expect(400)).body.error.code).toBe('WALLET_BALANCE_LIMIT');
      expect((await ctx.http().get('/v1/wallet').set(client.auth).expect(200)).body.deposits).toMatchObject({ available: true, max: 1000 });
      await ctx.http().put('/v1/admin/settings/wallet').set(admin.auth).send({ depositsEnabled: false, minDeposit: 200, maxDeposit: 5000, maxBalance: 12000, reason: 'Pause' }).expect(200);
      expect((await deposit(500).expect(503)).body.error.code).toBe('DEPOSITS_PAUSED');
    });
  });

  describe('comptabilité et console', () => {
    it('tient un livre équilibré dont l’argent reçu couvre les portefeuilles', async () => {
      const res = await ctx.http().get('/v1/admin/ledger/check').set(finance.auth).expect(200);
      expect(res.body).toMatchObject({ balanced: true, fedapayFunds: 11000, walletsTotal: 11000, fundsCoverWallets: true });
      await ctx.http().get('/v1/admin/ledger/check').set(support.auth).expect(403);
    });

    it('liste et relit les dépôts pour la finance', async () => {
      const list = await ctx.http().get('/v1/admin/deposits?status=succeeded').set(finance.auth).expect(200);
      expect(list.body).toHaveLength(4);
      expect(list.body[0]).toMatchObject({ user: { phone: '+229 01 97 60 00 04' }, providerEnvironment: 'sandbox' });
      const user = await ctx.http().get(`/v1/admin/users/${client.userId}`).set(finance.auth).expect(200);
      expect(user.body.walletBalance).toBe(11000);
    });

    it('refuse en base une opération déséquilibrée, toute retouche du livre et la réouverture d’un dépôt', async () => {
      const c = await ctx.pool.connect();
      try {
        await c.query('begin');
        const [{ id: entry }] = (await c.query("insert into ledger_entries (kind, reference, memo) values ('test', 'x', 'pirate') returning id")).rows;
        const [{ id: account }] = (await c.query("select id from ledger_accounts where code = 'platform:fedapay:funds'")).rows;
        await c.query('insert into ledger_postings (entry_id, account_id, amount) values ($1, $2, 1000000)', [entry, account]);
        await expect(c.query('commit')).rejects.toThrow(/déséquilibrée/);
      } finally {
        c.release();
      }
      await expect(ctx.query('update ledger_postings set amount = amount * 2')).rejects.toThrow(/ajout seul/);
      await expect(ctx.query('delete from ledger_entries')).rejects.toThrow(/ajout seul/);
      await expect(ctx.query("update wallet_deposits set status = 'pending', ledger_entry_id = null where status = 'succeeded'")).rejects.toThrow(/déjà clos/);
      await expect(ctx.query("update wallet_deposits set amount = 1 where status = 'succeeded'")).rejects.toThrow(/ne se modifient pas/);
      expect(await balance()).toBe(11000);
    });
  });
});
