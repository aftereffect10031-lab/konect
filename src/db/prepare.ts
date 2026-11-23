/**
 * Préparation de la base avant le démarrage du serveur, sur les hébergeurs sans console (Render…) :
 * applique les migrations, puis, si FIRST_ADMIN_PHONE et FIRST_ADMIN_EMAIL sont renseignés et qu'aucun administrateur
 * n'existe encore, crée ce compte (numéro et adresse e-mail) avec le rôle d'administrateur.
 * Lancement : node dist/db/prepare.js && node dist/main.js
 */
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { loadDotEnv } from '../config/dotenv';
import { normalizeBeninPhone } from '../common/phone';
import { normalizeEmail } from '../modules/auth/mail';
import { runMigrations } from './migrate';
import * as schema from './schema';

/** Donne le rôle admin au numéro s'il n'y a encore aucun administrateur. Renvoie ce qui a été fait. */
export async function ensureFirstAdmin(databaseUrl: string, rawPhone: string | undefined, rawEmail: string | undefined): Promise<'granted' | 'exists' | 'skipped'> {
  if (!rawPhone?.trim()) return 'skipped';
  const phone = normalizeBeninPhone(rawPhone);
  if (!phone) throw new Error(`FIRST_ADMIN_PHONE invalide (${rawPhone}). Exemple : 0197123456`);
  // L'adresse est obligatoire : sans elle, le premier qui se connecterait avec ce numéro choisirait l'adresse du compte administrateur.
  const email = normalizeEmail(rawEmail);
  if (!email) throw new Error('FIRST_ADMIN_EMAIL manquant ou invalide : indiquez l’adresse e-mail du premier administrateur.');
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    return await db.transaction(async (tx) => {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.userRoles)
        .where(eq(schema.userRoles.role, 'admin'));
      if (n > 0) return 'exists' as const;
      await tx.insert(schema.users).values({ phone, email }).onConflictDoNothing();
      let [user] = await tx.select().from(schema.users).where(eq(schema.users.phone, phone));
      if (!user.email) [user] = await tx.update(schema.users).set({ email }).where(eq(schema.users.id, user.id)).returning();
      if (user.email !== email) throw new Error(`Le numéro ${rawPhone} est déjà lié à une autre adresse e-mail.`);
      await tx
        .insert(schema.userRoles)
        .values([
          { userId: user.id, role: 'client' },
          { userId: user.id, role: 'admin' },
        ])
        .onConflictDoNothing();
      await tx
        .insert(schema.auditLogs)
        .values({ actorId: null, action: 'role.granted', targetType: 'user', targetId: user.id, reason: 'Premier administrateur (FIRST_ADMIN_PHONE)', metadata: { role: 'admin', phone, email } });
      return 'granted' as const;
    });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL est obligatoire : reliez la base de données au service.');
    process.exit(1);
  }
  runMigrations(url)
    .then(async () => {
      console.log('Migrations appliquées.');
      const r = await ensureFirstAdmin(url, process.env.FIRST_ADMIN_PHONE, process.env.FIRST_ADMIN_EMAIL);
      if (r === 'granted') console.log(`Premier administrateur : ${process.env.FIRST_ADMIN_PHONE} (${process.env.FIRST_ADMIN_EMAIL}).`);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
