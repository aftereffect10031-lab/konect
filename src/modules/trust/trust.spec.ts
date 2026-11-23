import { isAllowedPushEndpoint, pushUrl } from '../push/push.service';
import { payoutOutcome } from '../wallet/fedapay';
import { trustScore } from './trust.service';

const base = { completed: 0, rejected: 0, upheldClaims: 0, ratingSum: 0, ratingCount: 0 };

describe('score de confiance', () => {
  it('part de 88 pour une boutique sans historique, affichée « Nouveau »', () => {
    expect(trustScore('shop', base)).toMatchObject({ score: 88, level: 'new', label: 'Nouveau', rating: { average: null, count: 0 } });
  });

  it('lisse les premières notes : un seul 1/5 ne fait pas tomber le score', () => {
    const one = trustScore('shop', { ...base, completed: 3, ratingSum: 1, ratingCount: 1 });
    expect(one.score).toBeGreaterThan(70);
    const many = trustScore('shop', { ...base, completed: 30, ratingSum: 30, ratingCount: 30 });
    expect(many.score).toBeLessThan(50);
    expect(many.level).toBe('watch');
  });

  it('pénalise les commandes refusées et les réclamations données au client', () => {
    const good = trustScore('shop', { ...base, completed: 20, ratingSum: 90, ratingCount: 20 });
    const refusing = trustScore('shop', { ...base, completed: 20, rejected: 20, ratingSum: 90, ratingCount: 20 });
    const claimed = trustScore('shop', { ...base, completed: 20, upheldClaims: 7, ratingSum: 90, ratingCount: 20 });
    expect(good.level).toBe('excellent');
    expect(refusing.score).toBeLessThan(good.score - 10);
    expect(claimed.score).toBeLessThan(good.score - 10);
  });

  it('note le livreur sur les avis et les colis non reçus, sans notion de refus', () => {
    const d = trustScore('driver', { ...base, completed: 10, ratingSum: 50, ratingCount: 10 });
    expect(d).toMatchObject({ level: 'excellent', rating: { average: 5, count: 10 } });
    expect(d).not.toHaveProperty('rejectedOrders');
    expect(trustScore('driver', { ...base, completed: 10, upheldClaims: 4, ratingSum: 50, ratingCount: 10 }).score).toBeLessThan(d.score);
  });
});

describe('notifications sur le téléphone', () => {
  it('n’envoie qu’aux services de notification des navigateurs, en https', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QGq')).toBe(true);
    expect(isAllowedPushEndpoint('https://db5p.notify.windows.com/w/?token=abc')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.example/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(isAllowedPushEndpoint('pas une adresse')).toBe(false);
  });

  it('ouvre le bon écran selon la notification', () => {
    expect(pushUrl('order.placed', { orderId: 'o1' })).toBe('#/b/commande/o1');
    expect(pushUrl('order.accepted', { orderId: 'o1' })).toBe('#/commande/o1');
    expect(pushUrl('mission.available', { orderId: 'o1' })).toBe('#/l');
    expect(pushUrl('wallet.deposit_succeeded', null)).toBe('#/portefeuille');
    expect(pushUrl('payout.sent', { url: '#/b/versements' })).toBe('#/b/versements');
    expect(pushUrl('payout.sent', { url: 'https://evil.example' })).toBe('#/notifications');
  });
});

describe('statuts de versement FedaPay', () => {
  it('ne compte comme versé que « sent », comme échoué que « failed »', () => {
    expect(payoutOutcome('sent')).toBe('sent');
    expect(payoutOutcome('FAILED')).toBe('failed');
    for (const s of ['pending', 'started', 'processing', 'inconnu']) expect(payoutOutcome(s)).toBe('sending');
  });
});
