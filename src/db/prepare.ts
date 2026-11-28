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

/**
 * Donne le rôle admin à cette adresse s'il n'y a encore aucun administrateur. Renvoie ce qui a été fait.
 * Le numéro (FIRST_ADMIN_PHONE) est un complément : s'il appartient déjà à un autre compte, l'administrateur est nommé sans lui,
 * avec un avertissement, plutôt que d'empêcher le serveur de démarrer.
 */
export async function ensureFirstAdmin(
  databaseUrl: string,
  rawEmail: string | undefined,
  rawPhone?: string,
  warn: (message: string) => void = (m) => console.warn(m),
): Promise<'granted' | 'exists' | 'skipped'> {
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
      const [byEmail] = await tx.select().from(schema.users).where(eq(schema.users.email, email));
      const [byPhone] = phone ? await tx.select().from(schema.users).where(eq(schema.users.phone, phone)) : [];
      if (n > 0) {
        // Compte créé par une version précédente, avec son seul numéro : on lui rattache l'adresse pour qu'il puisse se connecter.
        if (byPhone && !byPhone.email && !byEmail) await tx.update(schema.users).set({ email, updatedAt: new Date() }).where(eq(schema.users.id, byPhone.id));
        return 'exists' as const;
      }
      let user = byEmail;
      if (!user && byPhone && !byPhone.email) {
        // Ancien compte ouvert avec ce numéro, sans adresse : il devient le compte de l'administrateur.
        [user] = await tx.update(schema.users).set({ email, updatedAt: new Date() }).where(eq(schema.users.id, byPhone.id)).returning();
      }
      const phoneFree = phone && !byPhone;
      if (!user) [user] = await tx.insert(schema.users).values({ email, phone: phoneFree ? phone : null }).returning();
      else if (phoneFree && !user.phone) [user] = await tx.update(schema.users).set({ phone, updatedAt: new Date() }).where(eq(schema.users.id, user.id)).returning();
      if (phone && byPhone && byPhone.id !== user.id) {
        warn(`FIRST_ADMIN_PHONE : le numéro ${rawPhone} appartient déjà à un autre compte. L'administrateur ${email} est nommé sans ce numéro ; il pourra en indiquer un dans son profil.`);
      }
      await tx
        .insert(schema.userRoles)
        .values([
          { userId: user.id, role: 'client' },
          { userId: user.id, role: 'admin' },
        ])
        .onConflictDoNothing();
      await tx
        .insert(schema.auditLogs)
        .values({ actorId: null, action: 'role.granted', targetType: 'user', targetId: user.id, reason: 'Premier administrateur (FIRST_ADMIN_EMAIL)', metadata: { role: 'admin', email, phone: user.phone } });
      return 'granted' as const;
    });
  } finally {
    await pool.end();
  }
}

/** Message lisible d'une erreur de base : drizzle cache la cause (contrainte, colonne…) derrière « Failed query ». */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: { message?: string; detail?: string } }).cause;
  const firstLine = err.message.split('\n')[0];
  return cause?.message ? `${firstLine}\n  cause : ${cause.message}${cause.detail ? ` (${cause.detail})` : ''}` : err.message;
}

/** Migrations, puis premier administrateur. Lancé par le serveur à chaque démarrage, et par `node dist/db/prepare.js`. */
export async function prepareDatabase(databaseUrl: string, firstAdminEmail?: string, firstAdminPhone?: string): Promise<void> {
  await runMigrations(databaseUrl);
  console.log('Migrations appliquées.');
  // Nommer l'administrateur ne doit jamais empêcher le site de démarrer : en cas de problème, on l'écrit et on continue.
  try {
    const r = await ensureFirstAdmin(databaseUrl, firstAdminEmail, firstAdminPhone);
    if (r === 'granted') console.log(`Premier administrateur : ${firstAdminEmail}.`);
  } catch (err) {
    console.error(`Premier administrateur non nommé : ${describeError(err)}`);
  }
}

if (require.main === module) {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL est obligatoire : reliez la base de données au service.');
    process.exit(1);
  }
  prepareDatabase(url, process.env.FIRST_ADMIN_EMAIL, process.env.FIRST_ADMIN_PHONE).catch((err) => {
    console.error(describeError(err));
    process.exit(1);
  });
}
