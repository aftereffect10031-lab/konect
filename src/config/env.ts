import { z } from 'zod';

const bool = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((v) => v === 'true');

/** Une variable présente mais vide (« PUBLIC_API_URL= ») vaut absente. */
const optionalUrl = z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional());
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL est obligatoire'),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
    TRUST_PROXY: bool('false'),
    CORS_ORIGINS: z.string().default(''),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    JWT_SECRET: z.string().min(32, 'JWT_SECRET doit contenir au moins 32 caractères'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

    OTP_PEPPER: z.string().min(32, 'OTP_PEPPER doit contenir au moins 32 caractères'),
    OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    OTP_MAX_PER_WINDOW: z.coerce.number().int().positive().default(3),
    OTP_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
    OTP_MAX_PER_DAY: z.coerce.number().int().positive().default(10),
    OTP_MAX_PER_IP_PER_HOUR: z.coerce.number().int().positive().default(30),
    // Envoi des e-mails (codes de connexion), utilisé tant que la console n'a pas enregistré de réglage.
    EMAIL_PROVIDER: z.enum(['console', 'brevo', 'smtp']).default('console'),
    BREVO_API_KEY: optionalString,
    /** Serveur SMTP (ex. Mailtrap : live.smtp.mailtrap.io, port 2525, identifiant « api », mot de passe = jeton d'API). */
    SMTP_HOST: optionalString,
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    /** true : TLS dès la connexion (port 465). Par défaut : vrai seulement pour le port 465 ; sinon STARTTLS si proposé. */
    SMTP_SECURE: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['true', 'false']).optional()).transform((v) => (v === undefined ? undefined : v === 'true')),
    /** Adresse d'expédition, vérifiée chez le fournisseur d'e-mail (ex. connexion@votre-domaine) */
    EMAIL_FROM: z.preprocess((v) => (v === '' ? undefined : v), z.string().email('EMAIL_FROM : adresse e-mail attendue').optional()),
    EMAIL_FROM_NAME: z.string().default('KÓNÉCT'),
    /** Réservé aux tests : remplace l'adresse de l'API Brevo. Refusé en production. */
    BREVO_API_BASE: optionalUrl,

    // Clé de chiffrement des secrets enregistrés depuis la console (e-mail, FedaPay, e-MECeF).
    SETTINGS_ENCRYPTION_KEY: z.string().min(32, 'SETTINGS_ENCRYPTION_KEY doit contenir au moins 32 caractères'),
    // Adresse publique de l'API, pour afficher l'URL de notification à déclarer chez FedaPay.
    PUBLIC_API_URL: optionalUrl,
    // Réservé aux tests : remplace l'adresse de l'API FedaPay. Refusé en production.
    FEDAPAY_API_BASE: optionalUrl,
    /** Réservé aux tests : adresse d'un faux serveur e-MECeF */
    EMCF_API_BASE: optionalUrl,
    INVOICE_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(0).default(5_000),
    /** Passage d'une invitation de livreur à la suivante quand le délai de réponse est écoulé */
    DISPATCH_INTERVAL_MS: z.coerce.number().int().min(0).default(10_000),
    /** Relecture chez FedaPay des dépôts restés en attente */
    DEPOSIT_SYNC_INTERVAL_MS: z.coerce.number().int().min(0).default(120_000),
    /** Effacement des données arrivées au bout de leur durée de conservation (toutes les 6 heures) */
    RETENTION_INTERVAL_MS: z.coerce.number().int().min(0).default(21_600_000),
    /** Application Google Play (Trusted Web Activity) : nom du paquet et empreintes SHA-256 de ses certificats, séparées par des virgules */
    ANDROID_PACKAGE: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^([a-z][a-z0-9_]*\.)+[a-z][a-z0-9_]*$/, 'Nom de paquet Android invalide').optional()),
    ANDROID_CERT_SHA256: z.string().default(''),
    /** Relecture des versements en cours chez FedaPay (ms) ; 0 la coupe (tests). */
    PAYOUT_SYNC_INTERVAL_MS: z.coerce.number().int().min(0).default(120_000),
    /** Envoi des notifications sur les téléphones (ms) ; 0 le coupe (tests). */
    PUSH_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(0).default(4_000),

    /** local : disque du serveur ; database : dans PostgreSQL (Render et hébergeurs sans disque durable) ; s3 : stockage objet */
    STORAGE_DRIVER: z.enum(['local', 's3', 'database']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./storage'),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),

    MARKETPLACE_REQUIRES_VERIFICATION: bool('true'),
    /** Numéro du premier administrateur (facultatif) ; voir FIRST_ADMIN_EMAIL. */
    FIRST_ADMIN_PHONE: optionalString,
    /** Adresse e-mail du premier administrateur, nommé au démarrage s'il n'y en a encore aucun : son code y est envoyé (ou écrit dans le journal tant que l'e-mail n'est pas réglé). */
    FIRST_ADMIN_EMAIL: optionalString,
    THROTTLE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  })
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === 'brevo' && !(env.BREVO_API_KEY && env.EMAIL_FROM)) {
      ctx.addIssue({ code: 'custom', path: ['BREVO_API_KEY'], message: 'avec EMAIL_PROVIDER=brevo, BREVO_API_KEY et EMAIL_FROM sont obligatoires' });
    }
    if (env.EMAIL_PROVIDER === 'smtp' && !(env.SMTP_HOST && env.EMAIL_FROM)) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'avec EMAIL_PROVIDER=smtp, SMTP_HOST et EMAIL_FROM sont obligatoires' });
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_PASSWORD'], message: 'SMTP_USER et SMTP_PASSWORD vont ensemble' });
    }
    if (env.NODE_ENV === 'production' && env.BREVO_API_BASE) {
      ctx.addIssue({ code: 'custom', path: ['BREVO_API_BASE'], message: 'réservé aux tests, refusé en production.' });
    }
    if (env.NODE_ENV === 'production' && env.EMCF_API_BASE) {
      ctx.addIssue({ code: 'custom', path: ['EMCF_API_BASE'], message: 'réservé aux tests, refusé en production.' });
    }
    if (env.NODE_ENV === 'production' && env.FEDAPAY_API_BASE) {
      ctx.addIssue({ code: 'custom', path: ['FEDAPAY_API_BASE'], message: 'réservé aux tests, refusé en production.' });
    }
    if (env.NODE_ENV === 'production') {
      for (const key of ['JWT_SECRET', 'OTP_PEPPER', 'SETTINGS_ENCRYPTION_KEY'] as const) {
        if (env[key].includes('remplacez-moi')) ctx.addIssue({ code: 'custom', path: [key], message: 'valeur d’exemple : générez un vrai secret.' });
      }
    }
    if (env.STORAGE_DRIVER === 's3' && !(env.S3_BUCKET && env.S3_REGION)) {
      ctx.addIssue({ code: 'custom', path: ['S3_BUCKET'], message: 'S3_BUCKET et S3_REGION sont obligatoires avec STORAGE_DRIVER=s3' });
    }
  });

export type Env = z.infer<typeof envSchema>;
export const ENV = Symbol('ENV');

/** Lit et valide la configuration. Le serveur refuse de démarrer si une variable est absente ou incohérente. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Sur Render, l'adresse publique du service est fournie d'office : elle sert tant qu'aucun domaine n'est renseigné.
  const withDefaults = {
    ...source,
    PUBLIC_API_URL: source.PUBLIC_API_URL || source.RENDER_EXTERNAL_URL,
    // Clé Brevo ou serveur SMTP fournis sans EMAIL_PROVIDER : on s'en sert (Brevo d'abord).
    EMAIL_PROVIDER: source.EMAIL_PROVIDER || (source.BREVO_API_KEY ? 'brevo' : source.SMTP_HOST ? 'smtp' : undefined),
  };
  const parsed = envSchema.safeParse(withDefaults);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `- ${i.path.join('.') || '(racine)'} : ${i.message}`);
    throw new Error(`Configuration invalide :\n${lines.join('\n')}`);
  }
  return parsed.data;
}
