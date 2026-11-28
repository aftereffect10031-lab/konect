/**
 * Préparation de la base avant le démarrage du serveur, sur les hébergeurs sans console (Render…) :
 * applique les migrations, puis, si FIRST_ADMIN_EMAIL est renseigné et qu'aucun administrateur n'existe encore,
 * crée ce compte (adresse e-mail, et numéro si FIRST_ADMIN_PHONE est donné) avec le rôle d'administrateur.
 * Le serveur le fait lui-même à chaque démarrage ; `node dist/db/prepare.js` le fait sans démarrer le serveur.
 */
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { loadDotEnv } from '../config/dotenv';
import { normalizeBeninPhone } from '../common/phone';
import { normalizeEmail } from '../modules/auth/mail';
import { runMigrations } from './migrate';
import * as schema from './schema';

/** Donne le rôle admin à cette adresse s'il n'y a encore aucun administrateur. Renvoie ce qui a été fait. */
export async function ensureFirstAdmin(databaseUrl: string, rawEmail: string | undefined, rawPhone?: string): Promise<'granted' | 'exists' | 'skipped'> {
  if (!rawEmail?.trim()) return 'skipped';
  const email = normalizeEmail(rawEmail);
  if (!email) throw new Error(`FIRST_ADMIN_EMAIL invalide (${rawEmail}).`);
  const phone = rawPhone?.trim() ? normalizeBeninPhone(rawPhone) : null;
  if (rawPhone?.trim() && !phone) throw new Error(`FIRST_ADMIN_PHONE invalide (${rawPhone}). Exemple : 0197123456`);
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    return await db.transaction(async (tx) => {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.userRoles)
        .where(eq(schema.userRoles.role, 'admin'));
      if (n > 0) {
        // Compte créé par une version précédente, avec son seul numéro : on lui rattache l'adresse pour qu'il puisse se connecter.
        if (phone) {
          const [byPhone] = await tx.select().from(schema.users).where(eq(schema.users.phone, phone));
          const [taken] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
          if (byPhone && !byPhone.email && !taken) await tx.update(schema.users).set({ email }).where(eq(schema.users.id, byPhone.id));
        }
        return 'exists' as const;
      }
      await tx.insert(schema.users).values({ email, phone }).onConflictDoNothing();
      let [user] = await tx.select().from(schema.users).where(eq(schema.users.email, email));
      if (!user) throw new Error(`Le numéro ${rawPhone} est déjà lié à une autre adresse e-mail.`);
      if (!user.phone && phone) [user] = await tx.update(schema.users).set({ phone }).where(eq(schema.users.id, user.id)).returning();
      await tx
        .insert(schema.userRoles)
        .values([
          { userId: user.id, role: 'client' },
          { userId: user.id, role: 'admin' },
        ])
        .onConflictDoNothing();
      await tx
        .insert(schema.auditLogs)
        .values({ actorId: null, action: 'role.granted', targetType: 'user', targetId: user.id, reason: 'Premier administrateur (FIRST_ADMIN_EMAIL)', metadata: { role: 'admin', email, phone } });
      return 'granted' as const;
    });
  } finally {
    await pool.end();
  }
}

/** Migrations, puis premier administrateur. Lancé par le serveur à chaque démarrage, et par `node dist/db/prepare.js`. */
export async function prepareDatabase(databaseUrl: string, firstAdminEmail?: string, firstAdminPhone?: string): Promise<void> {
  await runMigrations(databaseUrl);
  console.log('Migrations appliquées.');
  const r = await ensureFirstAdmin(databaseUrl, firstAdminEmail, firstAdminPhone);
  if (r === 'granted') console.log(`Premier administrateur : ${firstAdminEmail}.`);
}

if (require.main === module) {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL est obligatoire : reliez la base de données au service.');
    process.exit(1);
  }
  prepareDatabase(url, process.env.FIRST_ADMIN_EMAIL, process.env.FIRST_ADMIN_PHONE).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
