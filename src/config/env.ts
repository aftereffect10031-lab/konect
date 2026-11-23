import { z } from 'zod';

const bool = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((v) => v === 'true');

/** Une variable présente mais vide (« PUBLIC_API_URL= ») vaut absente. */
const optionalUrl = z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional());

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
    // Fournisseur SMS de départ, utilisé tant que la console n'a pas enregistré de réglage (premier administrateur).
    SMS_PROVIDER: z.enum(['console', 'twilio']).default('console'),
    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_FROM: z.string().optional(),
    TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),

    // Clé de chiffrement des secrets enregistrés depuis la console (Twilio, FedaPay).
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

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./storage'),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),

    MARKETPLACE_REQUIRES_VERIFICATION: bool('true'),
    THROTTLE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  })
  .superRefine((env, ctx) => {
    if (env.SMS_PROVIDER === 'twilio' && !(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && (env.TWILIO_FROM || env.TWILIO_MESSAGING_SERVICE_SID))) {
      ctx.addIssue({
        code: 'custom',
        path: ['TWILIO_ACCOUNT_SID'],
        message: 'avec SMS_PROVIDER=twilio, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN et TWILIO_FROM ou TWILIO_MESSAGING_SERVICE_SID sont obligatoires',
      });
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
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `- ${i.path.join('.') || '(racine)'} : ${i.message}`);
    throw new Error(`Configuration invalide :\n${lines.join('\n')}`);
  }
  return parsed.data;
}
