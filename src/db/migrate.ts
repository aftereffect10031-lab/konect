import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDotEnv } from '../config/dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

export const MIGRATIONS_FOLDER = join(__dirname, '..', '..', 'drizzle');

/** Dernière évolution de la base attendue par ce code. À mettre à jour avec chaque nouvelle migration (un test le vérifie). */
export const LATEST_MIGRATION = '0011_telephone_facultatif';

/**
 * Vérifie que le dossier drizzle/ livré avec le serveur est complet. Un envoi partiel sur GitHub (dossier drizzle/
 * oublié ou ancien) laisserait la base en retard sur le code, et chaque requête finirait en « Erreur interne ».
 */
export function checkMigrationsFolder(folder = MIGRATIONS_FOLDER): void {
  const journalPath = join(folder, 'meta', '_journal.json');
  const help = 'Envoyez sur GitHub le dossier drizzle/ complet (avec drizzle/meta/_journal.json), puis redéployez.';
  if (!existsSync(journalPath)) throw new Error(`Évolutions de la base introuvables (${journalPath}). ${help}`);
  const entries = (JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }).entries;
  const last = entries.at(-1)?.tag;
  if (last !== LATEST_MIGRATION) throw new Error(`Le dossier drizzle/ est ancien : dernière évolution ${last ?? 'aucune'}, attendue ${LATEST_MIGRATION}. ${help}`);
  const missing = entries.filter((e) => !existsSync(join(folder, `${e.tag}.sql`))).map((e) => `${e.tag}.sql`);
  if (missing.length) throw new Error(`Fichiers manquants dans drizzle/ : ${missing.join(', ')}. ${help}`);
}

/** Applique les migrations SQL versionnées du dossier drizzle/, dans l'ordre et une seule fois chacune. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  checkMigrationsFolder();
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_FOLDER });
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
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
