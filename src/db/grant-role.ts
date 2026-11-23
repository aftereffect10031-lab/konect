/**
 * Donne un rôle d'administration à un numéro de téléphone, en dehors de l'API.
 * Sert à créer le premier compte administrateur : npm run admin:grant -- 01XXXXXXXX admin adresse@exemple.bj
 * L'adresse e-mail (où arrivent les codes de connexion) est obligatoire si le compte n'en a pas encore.
 */
import { eq } from 'drizzle-orm';
import { loadDotEnv } from '../config/dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { normalizeBeninPhone } from '../common/phone';
import { normalizeEmail } from '../modules/auth/mail';
import * as schema from './schema';

const STAFF_ROLES = ['admin', 'finance', 'support', 'moderation'] as const;

async function main() {
  loadDotEnv();
  const [rawPhone, role = 'admin', rawEmail] = process.argv.slice(2);
  const email = rawEmail ? normalizeEmail(rawEmail) : null;
  if (rawEmail && !email) throw new Error('Adresse e-mail invalide.');
  const phone = normalizeBeninPhone(rawPhone ?? '');
  if (!phone) throw new Error('Numéro invalide. Exemple : npm run admin:grant -- 0197123456 admin');
  if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new Error(`Rôle inconnu. Rôles possibles : ${STAFF_ROLES.join(', ')}`);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL est obligatoire.');

  const pool = new Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.users).values({ phone, email }).onConflictDoNothing();
      let [user] = await tx.select().from(schema.users).where(eq(schema.users.phone, phone));
      if (!user.email && email) [user] = await tx.update(schema.users).set({ email }).where(eq(schema.users.id, user.id)).returning();
      if (!user.email) throw new Error('Ce compte n’a pas encore d’adresse e-mail : ajoutez-la après le rôle. Exemple : 0197123456 admin vous@exemple.bj');
      await tx.insert(schema.userRoles).values([{ userId: user.id, role: 'client' }, { userId: user.id, role }]).onConflictDoNothing();
      await tx.insert(schema.auditLogs).values({
        actorId: null,
        action: 'role.granted',
        targetType: 'user',
        targetId: user.id,
        reason: 'Attribution en ligne de commande',
        metadata: { role, phone, email: user.email },
      });
      console.log(`Rôle « ${role} » donné à ${phone}, ${user.email} (utilisateur ${user.id}).`);
    });
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
