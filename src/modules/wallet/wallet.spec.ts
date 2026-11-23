import { createHmac } from 'node:crypto';
import { Env } from '../../config/env';
import { Db } from '../../db/db.module';
import { SettingsService } from '../../common/settings.service';
import { haversineKm, inBenin, quote, SUGGESTED_TARIFF, DEFAULT_DELAYS } from '../delivery/pricing';
import { depositOutcome, transactionIdFromEvent, verifyFedaPaySignature } from './fedapay';

describe('signature des notifications FedaPay', () => {
  // Vecteur produit par la bibliothèque officielle fedapay-node 1.2.5 (Webhook.generateTestHeaderString).
  const payload = '{"name":"transaction.approved","entity":{"id":4242,"status":"approved","amount":5000}}';
  const header = 't=1763700000,s=11aee9f30a6f351209192497adf636ac50aa9a7f431d42de1bfde0e261437ff6';
  const secret = 'wh_sandbox_vecteur_de_test';

  it('accepte la signature calculée par la bibliothèque officielle', () => {
    expect(verifyFedaPaySignature(payload, header, secret, 300, 1763700000 + 60)).toBe(true);
  });

  it('refuse un corps modifié, un mauvais secret, un en-tête mal formé', () => {
    expect(verifyFedaPaySignature(payload.replace('5000', '50000'), header, secret, 300, 1763700060)).toBe(false);
    expect(verifyFedaPaySignature(payload, header, 'wh_autre', 300, 1763700060)).toBe(false);
    expect(verifyFedaPaySignature(payload, 's=abc', secret)).toBe(false);
    expect(verifyFedaPaySignature(payload, undefined, secret)).toBe(false);
    expect(verifyFedaPaySignature(payload, header, '', 300, 1763700060)).toBe(false);
  });

  it('refuse une notification rejouée plus de 5 minutes après sa signature', () => {
    expect(verifyFedaPaySignature(payload, header, secret, 300, 1763700000 + 301)).toBe(false);
  });

  it('accepte plusieurs signatures dont une seule valide (rotation du secret)', () => {
    const good = createHmac('sha256', secret).update(`1763700000.${payload}`).digest('hex');
    expect(verifyFedaPaySignature(payload, `t=1763700000,s=${'0'.repeat(64)},s=${good}`, secret, 300, 1763700001)).toBe(true);
  });

  it('trouve l’identifiant de transaction aux emplacements possibles', () => {
    expect(transactionIdFromEvent({ entity: { id: 12 } })).toBe('12');
    expect(transactionIdFromEvent({ object_id: '13' })).toBe('13');
    expect(transactionIdFromEvent({ data: { object: { id: 14 } } })).toBe('14');
    expect(transactionIdFromEvent({ name: 'x' })).toBeNull();
  });

  it('ne considère comme payés que les statuts approved et transferred', () => {
    expect(['approved', 'transferred', 'APPROVED'].map(depositOutcome)).toEqual(['succeeded', 'succeeded', 'succeeded']);
    expect(['declined', 'canceled', 'refunded', 'expired'].map(depositOutcome)).toEqual(['failed', 'failed', 'failed', 'failed']);
    expect(['pending', 'created', ''].map(depositOutcome)).toEqual(['pending', 'pending', 'pending']);
  });
});

describe('tarif de livraison', () => {
  const shop = { latitude: 6.36, longitude: 2.39 };

  it('mesure la distance à vol d’oiseau', () => {
    // Cotonou → Porto-Novo, environ 29 km à vol d'oiseau.
    expect(haversineKm({ latitude: 6.3654, longitude: 2.4183 }, { latitude: 6.4969, longitude: 2.6289 })).toBeCloseTo(27.5, 0);
  });

  it('applique base, kilomètres inclus, prix au km, arrondi et durée', () => {
    const q = quote(shop, { latitude: 6.37, longitude: 2.43 }, SUGGESTED_TARIFF, DEFAULT_DELAYS)!;
    expect(q).toMatchObject({ straightKm: 4.56, roadKm: 5.93, fee: 1100, limitApplied: null });
    expect(q.minutes).toEqual({ preparation: 60, pickup: 10, travel: 18, total: 88 });
  });

  it('applique le plancher et le plafond, et refuse au-delà de la distance maximale', () => {
    expect(quote(shop, { latitude: 6.3605, longitude: 2.3905 }, SUGGESTED_TARIFF, DEFAULT_DELAYS)).toMatchObject({ fee: 500 });
    expect(quote(shop, { latitude: 6.45, longitude: 2.25 }, SUGGESTED_TARIFF, DEFAULT_DELAYS)).toMatchObject({ fee: 2500, limitApplied: 'max', feeBeforeLimits: 3800 });
    expect(quote(shop, { latitude: 9.337, longitude: 2.63 }, SUGGESTED_TARIFF, DEFAULT_DELAYS)).toBeNull();
  });

  it('repère les coordonnées hors du Bénin, souvent inversées', () => {
    expect(inBenin({ latitude: 6.36, longitude: 2.39 })).toBe(true);
    expect(inBenin({ latitude: 2.39, longitude: 6.36 })).toBe(false);
  });
});

describe('chiffrement des réglages', () => {
  const service = (key: string) => new SettingsService({} as Db, { SETTINGS_ENCRYPTION_KEY: key } as Env);

  it('chiffre et déchiffre, sans laisser le secret lisible', () => {
    const s = service('k'.repeat(40));
    const sealed = s.seal('sk_live_ultra_secret', 'payments.fedapay.secretKey');
    expect(JSON.stringify(sealed)).not.toContain('ultra_secret');
    expect(s.open(sealed, 'payments.fedapay.secretKey')).toBe('sk_live_ultra_secret');
  });

  it('refuse un chiffré modifié, déplacé vers un autre champ ou lu avec une autre clé', () => {
    const s = service('k'.repeat(40));
    const sealed = s.seal('secret', 'a');
    expect(() => s.open({ ...sealed, data: Buffer.from('x').toString('base64') }, 'a')).toThrow();
    expect(() => s.open(sealed, 'b')).toThrow();
    expect(() => service('autre-cle-'.repeat(4)).open(sealed, 'a')).toThrow();
  });
});
