import { createHmac } from 'node:crypto';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * Faux serveur FedaPay pour les tests uniquement : il répond aux trois appels utilisés par l'API,
 * avec la forme de réponse de la bibliothèque officielle ({ "v1/transaction": … }).
 * Le serveur réel le remplace en production ; FEDAPAY_API_BASE y est refusé.
 */
export interface FakeTx {
  id: number;
  reference: string;
  amount: number;
  status: string;
  description: string;
  callback_url?: string;
  custom_metadata?: Record<string, string>;
  currency?: { iso: string };
}

export interface FakePayout {
  id: number;
  reference: string;
  amount: number;
  status: string;
  description?: string;
  merchant_reference?: string;
  customer?: Record<string, unknown>;
}

export class FakeFedaPay {
  readonly transactions = new Map<number, FakeTx>();
  readonly payouts = new Map<number, FakePayout>();
  /** Faux si les versements ne sont pas activés sur le compte (FedaPay les active sur demande). */
  payoutsEnabled = true;
  readonly requests: { method: string; path: string; auth: string | undefined; body: unknown }[] = [];
  acceptedKey = 'sk_sandbox_cle_de_test_0123456789';
  /** Code d'erreur à renvoyer au prochain appel, puis retour à la normale. */
  failNext: number | null = null;
  /** Erreur 500 au prochain appel sur ce chemin précis, puis retour à la normale. */
  failPath: string | null = null;
  /** Code d'erreur renvoyé à toutes les lectures tant qu'il est défini. */
  failReads: number | null = null;
  private server!: Server;
  private next = 1000;
  url = '';

  async start() {
    this.server = createServer(async (req, res) => {
      const body = await readBody(req);
      const path = (req.url ?? '').split('?')[0];
      this.requests.push({ method: req.method ?? '', path, auth: req.headers.authorization, body });
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (req.headers.authorization !== `Bearer ${this.acceptedKey}`) return send(401, { message: 'Unauthenticated' });
      if (this.failNext) {
        const code = this.failNext;
        this.failNext = null;
        return send(code, { message: 'Erreur simulée' });
      }
      if (this.failPath && path === this.failPath) {
        this.failPath = null;
        return send(500, { message: 'Erreur simulée' });
      }
      let m: RegExpMatchArray | null;
      if (req.method === 'POST' && path === '/v1/transactions') {
        const b = body as FakeTx;
        const tx: FakeTx = { ...b, id: this.next++, reference: `trx_${this.next}`, status: 'pending' };
        this.transactions.set(tx.id, tx);
        return send(201, { 'v1/transaction': tx });
      }
      if (req.method === 'POST' && (m = path.match(/^\/v1\/transactions\/(\d+)\/token$/))) {
        return send(200, { token: `tok_${m[1]}`, url: `https://sandbox-process.fedapay.com/tok_${m[1]}` });
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/transactions\/(\d+)$/))) {
        if (this.failReads) return send(this.failReads, { message: 'Indisponible' });
        const tx = this.transactions.get(Number(m[1]));
        return tx ? send(200, { 'v1/transaction': tx }) : send(404, { message: 'Not found' });
      }
      if (req.method === 'GET' && path === '/v1/transactions') return send(200, { 'v1/transactions': [] });
      if (req.method === 'POST' && path === '/v1/payouts') {
        if (!this.payoutsEnabled) return send(403, { message: 'Payouts are not enabled for this account' });
        const b = body as FakePayout;
        const p: FakePayout = { ...b, id: this.next++, reference: `pyt_${this.next}`, status: 'pending' };
        this.payouts.set(p.id, p);
        return send(201, { 'v1/payout': p });
      }
      if (req.method === 'PUT' && path === '/v1/payouts/start') {
        for (const { id } of (body as { payouts: { id: number }[] }).payouts) {
          const p = this.payouts.get(Number(id));
          if (!p) return send(404, { message: 'Not found' });
          p.status = 'started';
        }
        return send(200, { 'v1/payouts': [] });
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/payouts\/merchant\/([^/]+)$/))) {
        const ref = decodeURIComponent(m[1]);
        const p = [...this.payouts.values()].find((x) => x.merchant_reference === ref);
        return p ? send(200, { 'v1/payout': p }) : send(404, { message: 'Not found' });
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/payouts\/(\d+)$/))) {
        if (this.failReads) return send(this.failReads, { message: 'Indisponible' });
        const p = this.payouts.get(Number(m[1]));
        return p ? send(200, { 'v1/payout': p }) : send(404, { message: 'Not found' });
      }
      return send(404, { message: 'Route inconnue' });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop() {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  set(id: number, changes: Partial<FakeTx>) {
    Object.assign(this.transactions.get(id)!, changes);
  }

  setPayout(id: number, changes: Partial<FakePayout>) {
    Object.assign(this.payouts.get(id)!, changes);
  }

  /** Corps et en-tête signés comme FedaPay le fait, pour une transaction. */
  static webhook(secret: string, name: string, txId: number, timestamp = Math.floor(Date.now() / 1000)) {
    const body = JSON.stringify({ name, entity: { id: txId, status: name.split('.')[1] } });
    const sig = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    return { body, header: `t=${timestamp},s=${sig}` };
  }
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : null);
      } catch {
        resolve(data);
      }
    });
  });
}
