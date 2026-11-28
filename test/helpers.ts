import { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Pool } from 'pg';
import request from 'supertest';
import { createApp } from '../src/app';
import { Env, loadEnv } from '../src/config/env';
import { ConsoleMailProvider } from '../src/modules/auth/mail';

const TEMPLATE_DB = 'konect_test_template';

export interface Session {
  accessToken: string;
  refreshToken: string;
  userId: string;
  phone: string;
  auth: { Authorization: string };
}

export interface TestContext {
  app: INestApplication;
  env: Env;
  pool: Pool;
  http: () => ReturnType<typeof request>;
  login: (localPhone: string) => Promise<Session>;
  lastCode: (localPhone: string) => string;
  grantRole: (userId: string, role: string) => Promise<void>;
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
  close: () => Promise<void>;
}

/** Numéro local « 0197000001 » vers la forme enregistrée. */
export const e164 = (local: string) => `+229${local.replace(/\s/g, '')}`;
/** Adresse e-mail des comptes de test : déduite du numéro. */
export const emailFor = (local: string) => `u${local.replace(/\D/g, '')}@exemple.bj`;

/**
 * Démarre l'application sur une base dédiée, clonée de la base modèle migrée.
 * Les limites anti-abus sont relevées par défaut ; un test peut les rétablir via `overrides`.
 */
export async function startApp(overrides: Record<string, string> = {}): Promise<TestContext> {
  const server = process.env.KONECT_TEST_PG_SERVER;
  if (!server) throw new Error('KONECT_TEST_PG_SERVER absent : lancez les tests avec npm run test:e2e');
  const dbName = `konect_t_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: `${server}/postgres` });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName} TEMPLATE ${TEMPLATE_DB}`);
  await admin.end();

  const storageDir = mkdtempSync(join(tmpdir(), 'konect-files-'));
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: `${server}/${dbName}`,
    JWT_SECRET: 'test-jwt-secret-0123456789-abcdefghijklmnop',
    OTP_PEPPER: 'test-otp-pepper-0123456789-abcdefghijklmnop',
    SETTINGS_ENCRYPTION_KEY: 'test-settings-key-0123456789-abcdefghijklmnop',
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: storageDir,
    LOG_LEVEL: 'silent',
    THROTTLE_LIMIT_PER_MINUTE: '100000',
    OTP_MAX_PER_WINDOW: '1000',
    OTP_MAX_PER_DAY: '1000',
    OTP_MAX_PER_IP_PER_HOUR: '100000',
    PAYOUT_SYNC_INTERVAL_MS: '0',
    PUSH_DISPATCH_INTERVAL_MS: '0',
    INVOICE_DISPATCH_INTERVAL_MS: '0',
    DISPATCH_INTERVAL_MS: '0',
    DEPOSIT_SYNC_INTERVAL_MS: '0',
    RETENTION_INTERVAL_MS: '0',
    ...overrides,
  });
  const app = await createApp(env, { logger: false });
  await app.init();
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 2 });
  pool.on('error', () => undefined);

  const http = () => request(app.getHttpServer());
  const lastCode = (localOrEmail: string) => {
    const to = localOrEmail.includes('@') ? localOrEmail : emailFor(localOrEmail);
    const msg = [...ConsoleMailProvider.outbox].reverse().find((m) => m.to === to);
    const code = msg?.text.match(/\b(\d{6})\b/)?.[1];
    if (!code) throw new Error(`Aucun code envoyé à ${to}`);
    return code;
  };
  const login = async (local: string): Promise<Session> => {
    await http().post('/v1/auth/otp/request').send({ email: emailFor(local) }).expect(202);
    const res = await http().post('/v1/auth/otp/verify').send({ email: emailFor(local), code: lastCode(local), acceptTerms: true }).expect(200);
    // Inscription par e-mail ; le numéro de téléphone se renseigne dans le profil.
    await http().patch('/v1/me').set({ Authorization: `Bearer ${res.body.accessToken}` }).send({ phone: local }).expect(200);
    return {
      accessToken: res.body.accessToken,
      refreshToken: res.body.refreshToken,
      userId: res.body.user.id,
      phone: e164(local),
      auth: { Authorization: `Bearer ${res.body.accessToken}` },
    };
  };
  const query = async <T>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[];
  const grantRole = async (userId: string, role: string) => {
    await pool.query('insert into user_roles (user_id, role) values ($1, $2) on conflict do nothing', [userId, role]);
  };
  const close = async () => {
    await app.close();
    await pool.end();
    const c = new Client({ connectionString: `${server}/postgres` });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await c.end();
    rmSync(storageDir, { recursive: true, force: true });
  };
  return { app, env, pool, http, login, lastCode, grantRole, query, close };
}

/* Fichiers d'essai reconnus par leur signature binaire. */
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
export const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(64)]);
export const EXE = Buffer.concat([Buffer.from('MZ'), randomBytes(64)]);

/** Choisit le profil du compte (client, vendeur, livreur), comme à l'inscription. */
export async function setAccountType(ctx: TestContext, s: Session, accountType: 'client' | 'seller' | 'driver') {
  await ctx.http().patch('/v1/me').set(s.auth).send({ accountType }).expect(200);
}

/** Crée une boutique et renvoie son identifiant (le propriétaire devient un compte vendeur). */
export async function createShop(ctx: TestContext, owner: Session, name = 'Karité & Co', zoneCode = 'cadjehoun'): Promise<string> {
  await setAccountType(ctx, owner, 'seller');
  const res = await ctx
    .http()
    .post('/v1/shops')
    .set(owner.auth)
    .send({ name, activity: 'Cosmétiques naturels', zoneCode, phone: '0197111111' })
    .expect(201);
  return res.body.id;
}

/** Marque une boutique vérifiée directement en base, pour les tests qui ne portent pas sur la vérification. */
export async function markVerified(ctx: TestContext, shopId: string) {
  await ctx.query('update shops set verified_at = now() where id = $1', [shopId]);
}
