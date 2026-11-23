import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Client minimal de l'API FedaPay, écrit d'après la documentation publique et le code de la bibliothèque officielle
 * (fedapay-node 1.2.5). La bibliothèque n'est pas utilisée : elle dépend d'une version d'axios touchée par des
 * vulnérabilités sans correctif.
 *
 * Utilisé : POST /v1/transactions, POST /v1/transactions/{id}/token, GET /v1/transactions/{id} ;
 * pour les versements : POST /v1/payouts, PUT /v1/payouts/start, GET /v1/payouts/{id}, GET /v1/payouts/merchant/{référence}.
 * Les versements ne fonctionnent qu'une fois activés par le support FedaPay sur le compte marchand.
 */
export const FEDAPAY_BASES = { sandbox: 'https://sandbox-api.fedapay.com', live: 'https://api.fedapay.com' } as const;
export type FedaPayEnvironment = keyof typeof FEDAPAY_BASES;

export interface FedaPayTransaction {
  id: number | string;
  reference?: string;
  amount: number;
  status: string;
  description?: string;
}

export interface FedaPayPayout {
  id: number | string;
  reference?: string;
  amount: number;
  status: string;
  merchant_reference?: string;
}

export class FedaPayError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** La bibliothèque officielle lit l'objet sous la clé « v1/transaction » ; la documentation montre un objet à plat. Les deux sont acceptés. */
function unwrap<T>(json: unknown, name: string): T {
  const obj = json as Record<string, unknown>;
  return (obj?.[`v1/${name}`] ?? obj?.[name] ?? obj) as T;
}

export class FedaPayClient {
  private readonly base: string;

  constructor(
    private readonly secretKey: string,
    environment: FedaPayEnvironment,
    baseOverride?: string,
  ) {
    this.base = (baseOverride ?? FEDAPAY_BASES[environment]).replace(/\/+$/, '');
  }

  private async request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.secretKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new FedaPayError(0, `FedaPay injoignable : ${(err as Error).message}`);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* réponse non JSON */
    }
    if (!res.ok) {
      const msg = (json as { message?: string })?.message ?? text.slice(0, 200);
      throw new FedaPayError(res.status, `FedaPay ${res.status} : ${msg}`);
    }
    return json as T;
  }

  async createTransaction(input: { amount: number; description: string; callbackUrl?: string | null; metadata?: Record<string, string> }) {
    const json = await this.request('POST', '/transactions', {
      description: input.description,
      amount: input.amount,
      currency: { iso: 'XOF' },
      ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
      ...(input.metadata ? { custom_metadata: input.metadata } : {}),
    });
    return unwrap<FedaPayTransaction>(json, 'transaction');
  }

  /** Lien de la page de paiement FedaPay, où la personne choisit son opérateur et valide. */
  async createPaymentLink(transactionId: string | number): Promise<{ token: string; url: string }> {
    const json = await this.request<{ token: string; url: string }>('POST', `/transactions/${encodeURIComponent(String(transactionId))}/token`);
    return { token: json.token, url: json.url };
  }

  async getTransaction(transactionId: string | number) {
    const json = await this.request('GET', `/transactions/${encodeURIComponent(String(transactionId))}`);
    return unwrap<FedaPayTransaction>(json, 'transaction');
  }

  /**
   * Crée un versement (statut « pending » chez FedaPay). L'opérateur n'est pas imposé :
   * la documentation indique que FedaPay le déduit du numéro quand le mode est omis.
   */
  async createPayout(input: { amount: number; description: string; merchantReference: string; customer: { firstname: string; lastname: string; email: string; phone: string } }) {
    const json = await this.request('POST', '/payouts', {
      amount: input.amount,
      currency: { iso: 'XOF' },
      description: input.description,
      merchant_reference: input.merchantReference,
      customer: {
        firstname: input.customer.firstname,
        lastname: input.customer.lastname,
        email: input.customer.email,
        phone_number: { number: input.customer.phone, country: 'bj' },
      },
    });
    return unwrap<FedaPayPayout>(json, 'payout');
  }

  /** Lance l'envoi immédiat d'un versement déjà créé. */
  async startPayout(payoutId: string | number): Promise<void> {
    await this.request('PUT', '/payouts/start', { payouts: [{ id: Number.isNaN(Number(payoutId)) ? payoutId : Number(payoutId) }] });
  }

  /** Retrouve un versement par notre référence : évite d'en créer un second après une coupure. Null si inconnu. */
  async findPayoutByMerchantReference(reference: string): Promise<FedaPayPayout | null> {
    try {
      const json = await this.request('GET', `/payouts/merchant/${encodeURIComponent(reference)}`);
      return unwrap<FedaPayPayout>(json, 'payout');
    } catch (err) {
      if (err instanceof FedaPayError && err.status === 404) return null;
      throw err;
    }
  }

  async getPayout(payoutId: string | number) {
    const json = await this.request('GET', `/payouts/${encodeURIComponent(String(payoutId))}`);
    return unwrap<FedaPayPayout>(json, 'payout');
  }

  /** Vérifie la clé : une lecture simple qui ne crée rien. */
  async ping(): Promise<void> {
    await this.request('GET', '/transactions');
  }
}

/** Correspondance des statuts FedaPay. Seuls « approved » et « transferred » valent paiement reçu. */
export function depositOutcome(providerStatus: string): 'succeeded' | 'failed' | 'pending' {
  const s = providerStatus.toLowerCase();
  if (s === 'approved' || s === 'transferred') return 'succeeded';
  if (['declined', 'canceled', 'cancelled', 'refunded', 'expired'].includes(s)) return 'failed';
  return 'pending';
}

/** Statuts documentés d'un versement : pending, started, processing, sent, failed. */
export function payoutOutcome(providerStatus: string): 'sent' | 'failed' | 'sending' {
  const s = providerStatus.toLowerCase();
  if (s === 'sent') return 'sent';
  if (s === 'failed') return 'failed';
  return 'sending';
}

/**
 * Vérifie l'en-tête X-FEDAPAY-SIGNATURE, au format « t=<horodatage>,s=<signature> » :
 * HMAC-SHA256, avec le secret du point de réception, de « <horodatage>.<corps brut> ».
 * Même algorithme et même tolérance (5 minutes) que la bibliothèque officielle.
 */
export function verifyFedaPaySignature(rawBody: string, header: string | undefined, secret: string, toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  let timestamp = -1;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=');
    if (k?.trim() === 't') timestamp = parseInt(v, 10);
    if (k?.trim() === 's' && v) signatures.push(v.trim());
  }
  if (!Number.isFinite(timestamp) || timestamp < 0 || !signatures.length) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  const ok = signatures.some((s) => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) return false;
  return toleranceSeconds <= 0 || nowSeconds - timestamp <= toleranceSeconds;
}

/** Identifiant de transaction dans une notification : la forme exacte n'est pas documentée, plusieurs emplacements sont essayés. */
export function transactionIdFromEvent(event: Record<string, unknown>): string | null {
  const entity = event.entity as Record<string, unknown> | undefined;
  const data = event.data as Record<string, unknown> | undefined;
  const candidates = [entity?.id, event.object_id, (data?.object as Record<string, unknown> | undefined)?.id, data?.id];
  const found = candidates.find((c) => typeof c === 'number' || (typeof c === 'string' && c.length > 0));
  return found === undefined ? null : String(found);
}
