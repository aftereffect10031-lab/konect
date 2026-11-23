/**
 * Prépare PostgreSQL pour les tests de bout en bout.
 * - Si TEST_PG_SERVER_URL est fourni (ex. postgres://konect:konect@localhost:5432), ce serveur est utilisé.
 * - Sinon, un PostgreSQL 17 embarqué est démarré dans un dossier temporaire, sans Docker.
 * Une base modèle est migrée une fois ; chaque fichier de test en clone sa propre copie.
 */
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TEMPLATE_DB = 'konect_test_template';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export default async function globalSetup() {
  let serverUrl = process.env.TEST_PG_SERVER_URL;
  if (!serverUrl) {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    // Dossier créé par embedded-postgres lui-même, pour qu'il appartienne à l'utilisateur qui lance PostgreSQL.
    const databaseDir = join(tmpdir(), `konect-pg-${randomBytes(6).toString('hex')}`);
    const port = await freePort();
    const instance = new EmbeddedPostgres({ databaseDir, user: 'konect', password: 'konect', port, persistent: false, onLog: () => {} });
    await instance.initialise();
    await instance.start();
    globalThis.__KONECT_PG__ = instance;
    serverUrl = `postgres://konect:konect@127.0.0.1:${port}`;
  }

  const admin = new pg.Client({ connectionString: `${serverUrl}/postgres` });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB}`);
  await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: `${serverUrl}/${TEMPLATE_DB}`, max: 1 });
  await migrate(drizzle(pool), { migrationsFolder: join(root, 'drizzle') });
  await pool.end();

  process.env.KONECT_TEST_PG_SERVER = serverUrl;
}
