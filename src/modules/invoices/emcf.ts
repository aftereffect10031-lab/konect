/**
 * Client de l'API e-MCF de la DGI du Bénin (facture normalisée en ligne, « e-MECeF »).
 *
 * Écrit d'après la documentation publique de la DGI (page SDK et Swagger de developper.impots.bj/sygmef-emcf)
 * et le client généré à partir de ce Swagger :
 *   GET  /api/info/status            état de l'e-MCF, IFU et NIM du jeton, validité du jeton, demandes en attente
 *   GET  /api/info/taxGroups         taux des groupes de taxe A à F et de l'AIB
 *   POST /api/invoice                demande de facture → uid et totaux calculés par la DGI (facture en attente)
 *   PUT  /api/invoice/{uid}/confirm  finalisation → éléments de sécurité (codeMECeFDGI, qrCode, nim, compteurs, date)
 *   PUT  /api/invoice/{uid}/cancel   abandon d'une facture en attente
 * Authentification : jeton JWT délivré par la DGI au contribuable, envoyé en « Authorization: Bearer ».
 *
 * L'adresse de test est celle de la documentation DGI. L'adresse de production est celle reprise par les
 * bibliothèques publiques d'intégration : elle se confirme auprès de la DGI lors de l'activation du compte.
 */
export const EMCF_BASES = { test: 'https://developper.impots.bj/sygmef-emcf/api', production: 'https://sygmef.impots.bj/emcf/api' } as const;
export type EmcfEnvironment = keyof typeof EMCF_BASES;

export interface EmcfItem {
  name: string;
  price: number;
  quantity: number;
  taxGroup: string;
}

export interface EmcfInvoiceRequest {
  ifu: string;
  type: 'FV' | 'FA';
  items: EmcfItem[];
  client?: { name?: string; contact?: string; ifu?: string; address?: string };
  operator: { id?: string; name: string };
  payment: { name: string; amount: number }[];
  /** Facture d'avoir : code MECeF/DGI de la facture d'origine, sans tirets */
  reference?: string;
}

export interface EmcfInvoiceResponse {
  uid?: string;
  total?: number;
  errorCode?: string;
  errorDesc?: string;
  [k: string]: unknown;
}

export interface EmcfSecurityElements {
  dateTime?: string;
  qrCode?: string;
  codeMECeFDGI?: string;
  counters?: string;
  nim?: string;
  errorCode?: string;
  errorDesc?: string;
}

export interface EmcfStatus {
  status?: boolean;
  version?: string;
  ifu?: string;
  nim?: string;
  tokenValid?: string;
  serverDateTime?: string;
  pendingRequestsCount?: number;
}

export class EmcfError extends Error {
  constructor(
    /** 0 : la DGI n'a pas pu être jointe (on ne sait pas si la demande est arrivée) */
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
  get unreachable() {
    return this.status === 0 || this.status >= 500;
  }
}

export class EmcfClient {
  private readonly base: string;

  constructor(
    private readonly token: string,
    environment: EmcfEnvironment,
    baseOverride?: string,
  ) {
    this.base = (baseOverride ?? EMCF_BASES[environment]).replace(/\/+$/, '');
  }

  private async request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      throw new EmcfError(0, `e-MECeF injoignable : ${(err as Error).message}`);
    }
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      /* réponse non JSON */
    }
    if (res.status === 401 || res.status === 403) throw new EmcfError(res.status, 'Jeton e-MECeF refusé par la DGI (invalide ou expiré).', 'TOKEN');
    if (!res.ok) throw new EmcfError(res.status, `e-MECeF ${res.status} : ${String(json?.errorDesc ?? json?.message ?? text.slice(0, 200))}`, String(json?.errorCode ?? ''));
    // Les erreurs métier arrivent aussi avec un code 200, dans errorCode / errorDesc.
    if (json && json.errorCode && String(json.errorCode) !== '0') throw new EmcfError(422, `e-MECeF : ${String(json.errorDesc ?? json.errorCode)}`, String(json.errorCode));
    return json as T;
  }

  status() {
    return this.request<EmcfStatus>('GET', '/info/status');
  }

  taxGroups() {
    return this.request<Record<string, number>>('GET', '/info/taxGroups');
  }

  create(body: EmcfInvoiceRequest) {
    return this.request<EmcfInvoiceResponse>('POST', '/invoice', body);
  }

  confirm(uid: string) {
    return this.request<EmcfSecurityElements>('PUT', `/invoice/${encodeURIComponent(uid)}/confirm`);
  }

  cancel(uid: string) {
    return this.request<EmcfSecurityElements>('PUT', `/invoice/${encodeURIComponent(uid)}/cancel`);
  }
}
