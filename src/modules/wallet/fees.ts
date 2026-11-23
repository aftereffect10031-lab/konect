import { SettingsService } from '../../common/settings.service';
import { Exec } from '../../db/db.module';

/** Frais prélevés par FedaPay, en points de base (100 = 1 %), selon le contrat de KÓNÉCT. 0 tant qu'ils ne sont pas renseignés. */
export const PROVIDER_FEES_KEY = 'fees.fedapay';
export const PROVIDER_FEES_ACCOUNT = 'platform:fedapay:fees';

export interface ProviderFees {
  /** Sur chaque dépôt Mobile Money encaissé */
  depositBps: number;
  /** Sur chaque versement ou retrait envoyé par FedaPay */
  payoutBps: number;
}

export const DEFAULT_PROVIDER_FEES: ProviderFees = { depositBps: 0, payoutBps: 0 };

export async function providerFees(settings: SettingsService, exec?: Exec): Promise<ProviderFees> {
  return { ...DEFAULT_PROVIDER_FEES, ...((await settings.get<Partial<ProviderFees>>(PROVIDER_FEES_KEY, exec)) ?? {}) };
}

/** Frais arrondis au franc le plus proche. */
export function feeOf(amount: number, bps: number): number {
  return bps > 0 ? Math.round((amount * bps) / 10_000) : 0;
}
