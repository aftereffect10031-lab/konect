import { join } from 'node:path';
import { loadDotEnv } from '../config/dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

/** Applique les migrations SQL versionnées du dossier drizzle/, dans l'ordre et une seule fois chacune. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: join(__dirname, '..', '..', 'drizzle') });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL est obligatoire.');
    process.exit(1);
  }
  runMigrations(url)
    .then(() => console.log('Migrations appliquées.'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
