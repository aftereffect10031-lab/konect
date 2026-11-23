import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * Faux serveur e-MCF (DGI) pour les tests uniquement, sur le modèle de l'API publique :
 * GET /api/info/status, GET /api/info/taxGroups, POST /api/invoice, PUT /api/invoice/{uid}/confirm|cancel.
 * EMCF_API_BASE, qui le branche, est refusé en production.
 */
export interface FakeEmcfInvoice {
  uid: string;
  body: Record<string, unknown> & { items: { price: number; quantity: number; taxGroup: string }[]; type: string; reference?: string };
  state: 'pending' | 'confirmed' | 'cancelled';
  code?: string;
}

export class FakeEmcf {
  readonly invoices = new Map<string, FakeEmcfInvoice>();
  readonly requests: { method: string; path: string; auth: string | undefined; body: unknown }[] = [];
  acceptedToken = 'emcf_jeton_de_test_0123456789abcdef';
  ifu = '0202312345678';
  nim = 'TS01000123';
  /** Écart ajouté au total calculé (simule un groupe de taxe qui ajoute une taxe) */
  totalOffset = 0;
  /** Coupe la connexion au prochain appel sur ce chemin (la DGI ne répond pas) */
  dropNext: 'confirm' | 'create' | null = null;
  private server!: Server;
  private n = 0;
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
      if (req.headers.authorization !== `Bearer ${this.acceptedToken}`) return send(401, { message: 'Unauthorized' });
      if (req.method === 'GET' && path === '/api/info/status') {
        return send(200, {
          status: true,
          version: '1.0',
          ifu: this.ifu,
          nim: this.nim,
          tokenValid: new Date(Date.now() + 90 * 86400_000).toISOString(),
          serverDateTime: new Date().toISOString(),
          pendingRequestsCount: 0,
        });
      }
      if (req.method === 'GET' && path === '/api/info/taxGroups') return send(200, { a: 0, b: 18, c: 0, d: 18, e: 0, f: 0, aibA: 1, aibB: 5 });
      if (req.method === 'POST' && path === '/api/invoice') {
        if (this.dropNext === 'create') {
          this.dropNext = null;
          return req.socket.destroy();
        }
        const b = body as FakeEmcfInvoice['body'];
        if (b.ifu !== this.ifu) return send(200, { errorCode: '3', errorDesc: 'IFU vendeur invalide' });
        if (b.type === 'FA' && !b.reference) return send(200, { errorCode: '20', errorDesc: 'Référence de la facture originale manquante' });
        const uid = `uid-${++this.n}-${Date.now()}`;
        this.invoices.set(uid, { uid, body: b, state: 'pending' });
        const total = b.items.reduce((s, i) => s + Math.round(i.price * i.quantity), 0) + this.totalOffset;
        return send(200, {
          uid,
          ta: 0,
          tb: 18,
          tc: 0,
          td: 18,
          taa: 0,
          tab: total,
          tac: 0,
          tad: 0,
          tae: 0,
          taf: 0,
          hab: Math.round(total / 1.18),
          had: 0,
          vab: total - Math.round(total / 1.18),
          vad: 0,
          aib: 0,
          ts: 0,
          total,
        });
      }
      const m = /^\/api\/invoice\/([^/]+)\/(confirm|cancel)$/.exec(path);
      if (req.method === 'PUT' && m) {
        const inv = this.invoices.get(decodeURIComponent(m[1]));
        if (!inv) return send(200, { errorCode: '1', errorDesc: 'Facture introuvable' });
        if (m[2] === 'confirm' && this.dropNext === 'confirm') {
          // La DGI certifie, mais la réponse se perd en route.
          this.dropNext = null;
          inv.state = 'confirmed';
          inv.code = this.code();
          return req.socket.destroy();
        }
        if (inv.state !== 'pending') return send(200, { errorCode: '4', errorDesc: 'Facture déjà finalisée' });
        if (m[2] === 'cancel') {
          inv.state = 'cancelled';
          return send(200, {});
        }
        inv.state = 'confirmed';
        inv.code = this.code();
        return send(200, {
          dateTime: '22/11/2026 19:40:00',
          qrCode: `F;${this.nim};${inv.code.replace(/-/g, '')};${this.ifu};20261122194000`,
          codeMECeFDGI: inv.code,
          counters: `${this.n}/${this.n} ${inv.body.type}`,
          nim: this.nim,
        });
      }
      send(404, { message: 'Not found' });
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  private code() {
    const raw = `TEST${String(this.n).padStart(4, '0')}${Math.random().toString(36).slice(2).toUpperCase()}AAAAAAAAAAAAAAAAAAAA`.slice(0, 24);
    return raw.match(/.{4}/g)!.join('-');
  }

  stop() {
    return new Promise<void>((r) => this.server.close(() => r()));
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
