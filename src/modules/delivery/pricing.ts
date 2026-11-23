/** Calcul pur du prix et de la durée d'une livraison, sans base ni réseau : testé à part. */

export interface Point {
  latitude: number;
  longitude: number;
}

export interface Tariff {
  baseFee: number;
  includedKm: number;
  perKmFee: number;
  minFee: number;
  maxFee: number;
  roundingStep: number;
  roadFactor: number;
  maxDistanceKm: number;
}

export interface Delays {
  /** Temps laissé au livreur invité pour répondre */
  driverInvitationSeconds: number;
  /** Préparation de la commande par la boutique */
  preparationMinutes: number;
  /** Arrivée du livreur à la boutique et retrait du colis */
  pickupBufferMinutes: number;
  /** Vitesse moyenne en ville, pour estimer la durée du trajet */
  averageSpeedKmh: number;
  /** Délai de réclamation après la réception */
  claimWindowHours: number;
  /** Après l'acceptation de la boutique, temps au bout duquel le client peut signaler un colis absent (remboursement immédiat) */
  missingReportMinutes: number;
}

/**
 * Tarif proposé au lancement, à confirmer dans la console. Repères relevés à Cotonou en 2026 :
 * 1 000 à 2 000 FCFA pour un coursier moto indépendant, 1 200 à 2 500 FCFA chez Gozem.
 * Avec ces valeurs : 5 km à vol d'oiseau donnent environ 1 200 FCFA, et aucune course ne dépasse 2 500 FCFA.
 */
export const SUGGESTED_TARIFF: Tariff = {
  baseFee: 500,
  includedKm: 2,
  perKmFee: 150,
  minFee: 500,
  maxFee: 2500,
  roundingStep: 50,
  roadFactor: 1.3,
  maxDistanceKm: 30,
};

/** Valeurs de départ : invitation 3 min, préparation 60 min et réclamation 72 h viennent du dossier ; les deux autres sont à valider. */
export const DEFAULT_DELAYS: Delays = {
  driverInvitationSeconds: 180,
  preparationMinutes: 60,
  pickupBufferMinutes: 10,
  averageSpeedKmh: 20,
  claimWindowHours: 72,
  missingReportMinutes: 90,
};

/** Bénin, avec une marge : sert à détecter des coordonnées inversées ou fantaisistes. */
export const BENIN_BOUNDS = { minLat: 6.0, maxLat: 12.5, minLng: 0.6, maxLng: 4.0 };

export function inBenin(p: Point): boolean {
  return p.latitude >= BENIN_BOUNDS.minLat && p.latitude <= BENIN_BOUNDS.maxLat && p.longitude >= BENIN_BOUNDS.minLng && p.longitude <= BENIN_BOUNDS.maxLng;
}

/** Distance à vol d'oiseau en kilomètres (formule de haversine). */
export function haversineKm(a: Point, b: Point): number {
  const R = 6371.0088;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Quote {
  straightKm: number;
  roadKm: number;
  fee: number;
  feeBeforeLimits: number;
  limitApplied: 'min' | 'max' | null;
  minutes: { preparation: number; pickup: number; travel: number; total: number };
}

/**
 * Distance routière estimée = vol d'oiseau × coefficient de détour.
 * Prix = base + (distance routière − kilomètres inclus) × prix au km, arrondi au palier supérieur, puis borné.
 */
export function quote(from: Point, to: Point, tariff: Tariff, delays: Delays): Quote | null {
  const straightKm = haversineKm(from, to);
  const roadKm = straightKm * tariff.roadFactor;
  if (roadKm > tariff.maxDistanceKm) return null;
  const raw = tariff.baseFee + Math.max(0, roadKm - tariff.includedKm) * tariff.perKmFee;
  const rounded = Math.ceil(raw / tariff.roundingStep - 1e-9) * tariff.roundingStep;
  const fee = Math.min(tariff.maxFee, Math.max(tariff.minFee, rounded));
  const travel = Math.max(1, Math.ceil((roadKm / delays.averageSpeedKmh) * 60));
  return {
    straightKm: Math.round(straightKm * 100) / 100,
    roadKm: Math.round(roadKm * 100) / 100,
    fee,
    feeBeforeLimits: rounded,
    limitApplied: rounded < tariff.minFee ? 'min' : rounded > tariff.maxFee ? 'max' : null,
    minutes: {
      preparation: delays.preparationMinutes,
      pickup: delays.pickupBufferMinutes,
      travel,
      total: delays.preparationMinutes + delays.pickupBufferMinutes + travel,
    },
  };
}
