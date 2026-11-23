import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from '../config/env';
import { hashOtp, hashToken, newRefreshToken, safeEqualHex } from '../modules/auth/otp';
import { ADMIN_PERMISSIONS, adminRolesFor, SHOP_PERMISSIONS, shopCan } from './auth/permissions';
import { requireReason } from './errors';
import { sniffMime } from './files.service';
import { formatBeninPhone, normalizeBeninPhone } from './phone';
import { decodeCursor, discountPercent, encodeCursor, likePattern, pageLimit, slugify } from './util';

describe('numéros béninois', () => {
  it.each([
    ['01 97 12 34 56', '+2290197123456'],
    ['0197123456', '+2290197123456'],
    ['+229 01 97 12 34 56', '+2290197123456'],
    ['002290197123456', '+2290197123456'],
    ['229-01-97-12-34-56', '+2290197123456'],
    ['(01) 97.12.34.56', '+2290197123456'],
  ])('normalise « %s »', (input, expected) => {
    expect(normalizeBeninPhone(input)).toBe(expected);
  });

  it.each(['97123456', '0297123456', '01971234567', '+33 6 12 34 56 78', '01 97 12 34 5a', '', '   '])('refuse « %s »', (input) => {
    expect(normalizeBeninPhone(input)).toBeNull();
  });

  it('met en forme pour l’affichage', () => {
    expect(formatBeninPhone('+2290197123456')).toBe('+229 01 97 12 34 56');
  });
});

describe('identifiants de boutique', () => {
  it.each([
    ['Karité & Co', 'karite-et-co'],
    ['  Wax   Élégance  ', 'wax-elegance'],
    ['Tech Fidjrossè 2.0', 'tech-fidjrosse-2-0'],
    ['!!!', 'boutique'],
  ])('« %s » donne « %s »', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it('limite la longueur sans finir par un tiret', () => {
    const s = slugify('a'.repeat(59) + ' bcd');
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.endsWith('-')).toBe(false);
  });
});

describe('pagination et recherche', () => {
  it('relit le curseur qu’il a produit', () => {
    const c = { t: '2026-11-21T10:00:00.123Z', id: '6f1c1e5e-0000-4000-8000-000000000001' };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(undefined)).toBeNull();
  });

  it('rejette un curseur trafiqué', () => {
    expect(() => decodeCursor('pasducurseur')).toThrow('Curseur de pagination invalide.');
    expect(() => decodeCursor(Buffer.from(JSON.stringify({ t: 'hier', id: 'x' })).toString('base64url'))).toThrow();
  });

  it('borne la taille des pages entre 1 et 100, 20 par défaut', () => {
    expect([pageLimit(), pageLimit(0), pageLimit(500), pageLimit(7.9)]).toEqual([20, 1, 100, 7]);
  });

  it('échappe les jokers de recherche', () => {
    expect(likePattern('100%_vrai')).toBe('%100\\%\\_vrai%');
  });

  it('calcule la remise affichée', () => {
    expect([discountPercent(3500, 5000), discountPercent(3500, null), discountPercent(3500, 3500), discountPercent(9990, 10000)]).toEqual([30, null, null, 0]);
  });
});

describe('permissions', () => {
  it('ne donne la gestion de l’équipe et des documents qu’au propriétaire', () => {
    expect(SHOP_PERMISSIONS['members.manage']).toEqual(['owner']);
    expect(SHOP_PERMISSIONS['documents.manage']).toEqual(['owner']);
  });

  it('laisse la préparation lire les produits sans les modifier', () => {
    expect(shopCan('preparation', 'products.read')).toBe(true);
    expect(shopCan('preparation', 'products.write')).toBe(false);
    expect(shopCan('accounting', 'products.read')).toBe(false);
  });

  it('réserve les rôles, les taux et le journal à l’administrateur', () => {
    expect(adminRolesFor('roles.manage')).toEqual(['admin']);
    expect(adminRolesFor('commissions.manage')).toEqual(['admin']);
    expect(adminRolesFor('audit.read')).toEqual(['admin']);
  });

  it('donne au moins une permission à chaque rôle d’équipe', () => {
    for (const role of ['admin', 'finance', 'support', 'moderation']) {
      expect(Object.values(ADMIN_PERMISSIONS).some((roles) => (roles as readonly string[]).includes(role))).toBe(true);
    }
  });
});

describe('secrets de connexion', () => {
  const pepper = 'p'.repeat(32);

  it('lie l’empreinte du code au numéro', () => {
    expect(hashOtp(pepper, '+2290197000001', '123456')).not.toBe(hashOtp(pepper, '+2290197000002', '123456'));
    expect(hashOtp(pepper, '+2290197000001', '123456')).toBe(hashOtp(pepper, '+2290197000001', '123456'));
  });

  it('compare les empreintes à temps constant et sans erreur sur les longueurs différentes', () => {
    const a = hashToken('a');
    expect(safeEqualHex(a, hashToken('a'))).toBe(true);
    expect(safeEqualHex(a, hashToken('b'))).toBe(false);
    expect(safeEqualHex(a, 'ab')).toBe(false);
  });

  it('produit des jetons de renouvellement imprévisibles dont seule l’empreinte est gardée', () => {
    const t1 = newRefreshToken();
    const t2 = newRefreshToken();
    expect(t1.raw).not.toBe(t2.raw);
    expect(t1.raw.length).toBeGreaterThanOrEqual(43);
    expect(t1.hash).toBe(hashToken(t1.raw));
  });
});

describe('reconnaissance des fichiers', () => {
  it('identifie les types par leur signature', () => {
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.mime).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('%PDF-1.7 xxxx'))?.mime).toBe('application/pdf');
    expect(sniffMime(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))?.mime).toBe('image/webp');
    expect(sniffMime(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(Buffer.from('MZ\x90\0'))).toBeNull();
  });
});

describe('motifs obligatoires', () => {
  it('exige au moins 4 caractères utiles', () => {
    expect(() => requireReason('  ok ')).toThrow();
    expect(requireReason('  Fraude avérée ')).toBe('Fraude avérée');
  });
});

describe('configuration', () => {
  const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'j'.repeat(32), OTP_PEPPER: 'o'.repeat(32), SETTINGS_ENCRYPTION_KEY: 'k'.repeat(32) };

  it('applique les valeurs par défaut documentées', () => {
    const env = loadEnv(base);
    expect(env).toMatchObject({ ACCESS_TOKEN_TTL_SECONDS: 900, REFRESH_TOKEN_TTL_DAYS: 30, OTP_TTL_SECONDS: 300, OTP_MAX_ATTEMPTS: 5, MARKETPLACE_REQUIRES_VERIFICATION: true });
  });

  it('refuse de démarrer sans secret suffisant', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'court' })).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ JWT_SECRET: base.JWT_SECRET, OTP_PEPPER: base.OTP_PEPPER })).toThrow(/DATABASE_URL/);
  });

  it('exige une clé Brevo et une adresse d’expédition quand Brevo est choisi, et le choisit seul quand la clé est donnée', () => {
    expect(() => loadEnv({ ...base, EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-' + '0'.repeat(32) })).toThrow(/BREVO_API_KEY/);
    expect(() => loadEnv({ ...base, BREVO_API_KEY: 'xkeysib-' + '0'.repeat(32), EMAIL_FROM: 'pas-une-adresse' })).toThrow(/EMAIL_FROM/);
    const env = loadEnv({ ...base, BREVO_API_KEY: 'xkeysib-' + '0'.repeat(32), EMAIL_FROM: 'connexion@konect.bj' });
    expect(env.EMAIL_PROVIDER).toBe('brevo');
    expect(env.EMAIL_FROM_NAME).toBe('KÓNÉCT');
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', BREVO_API_BASE: 'http://127.0.0.1:9' })).toThrow(/BREVO_API_BASE/);
  });

  it('refuse en production l’adresse FedaPay de test et la clé de chiffrement manquante', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', FEDAPAY_API_BASE: 'http://127.0.0.1:9' })).toThrow(/FEDAPAY_API_BASE/);
    const { SETTINGS_ENCRYPTION_KEY: _k, ...withoutKey } = base;
    expect(() => loadEnv(withoutKey)).toThrow(/SETTINGS_ENCRYPTION_KEY/);
  });

  it('accepte le fichier .env.example tel quel en développement, mais pas ses secrets d’exemple en production', () => {
    const example = Object.fromEntries(
      readFileSync(join(__dirname, '..', '..', '.env.example'), 'utf8')
        .split('\n')
        .filter((l) => /^[A-Z0-9_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
    expect(loadEnv(example).PORT).toBe(3000);
    expect(() => loadEnv({ ...example, NODE_ENV: 'production' })).toThrow(/JWT_SECRET : valeur d’exemple/);
  });

  it('exige le compartiment et la région pour le stockage S3', () => {
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: 's3' })).toThrow(/S3_BUCKET/);
    expect(loadEnv({ ...base, STORAGE_DRIVER: 's3', S3_BUCKET: 'b', S3_REGION: 'eu-west-3' }).STORAGE_DRIVER).toBe('s3');
  });
});
