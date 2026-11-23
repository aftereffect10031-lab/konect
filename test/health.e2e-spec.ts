import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import request from 'supertest';
import { startApp, TestContext } from './helpers';

describe('Supervision et en-têtes', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await startApp();
  });
  afterAll(() => ctx.close());

  it('répond ok quand la base répond', async () => {
    const res = await ctx.http().get('/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'ok' });
  });

  it('pose les en-têtes de sécurité et masque la technologie', async () => {
    const res = await ctx.http().get('/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('publie la description OpenAPI hors production', async () => {
    const res = await ctx.http().get('/docs/openapi.json').expect(200);
    expect(res.body.info.title).toBe('API KÓNÉCT');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/v1/auth/otp/request', '/v1/catalog/products', '/v1/admin/documents/{id}/decision']));
  });

  it('renvoie une erreur 404 au format commun pour une route inconnue', async () => {
    const res = await ctx.http().get('/v1/nexiste-pas').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('répond 503 quand la base est injoignable', async () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://konect:konect@127.0.0.1:1/konect',
      JWT_SECRET: 'x'.repeat(40),
      OTP_PEPPER: 'y'.repeat(40),
      SETTINGS_ENCRYPTION_KEY: 'z'.repeat(40),
      LOG_LEVEL: 'silent',
    });
    const app = await createApp(env, { logger: false });
    await app.init();
    try {
      const res = await request(app.getHttpServer()).get('/v1/health').expect(503);
      expect(res.body).toMatchObject({ status: 'degraded', database: 'unreachable' });
    } finally {
      await app.close();
    }
  });

  it('applique la limite globale de requêtes', async () => {
    const limited = await startApp({ THROTTLE_LIMIT_PER_MINUTE: '3' });
    try {
      for (let i = 0; i < 3; i++) await limited.http().get('/v1/zones').expect(200);
      const res = await limited.http().get('/v1/zones').expect(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await limited.close();
    }
  });
});
