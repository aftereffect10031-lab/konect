/**
 * Donne un rôle d'équipe à un compte, en dehors de l'API (premier administrateur, secours).
 * Usage : npm run admin:grant -- adresse@exemple.bj admin [0197123456]
 * Le compte est créé s'il n'existe pas : la personne se connecte ensuite avec cette adresse e-mail.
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
  const [rawEmail, role = 'admin', rawPhone] = process.argv.slice(2);
  const email = normalizeEmail(rawEmail ?? '');
  if (!email) throw new Error('Adresse e-mail invalide. Exemple : npm run admin:grant -- vous@exemple.bj admin');
  if (!(STAFF_ROLES as readonly string[]).includes(role)) throw new Error(`Rôle inconnu. Rôles possibles : ${STAFF_ROLES.join(', ')}`);
  const phone = rawPhone ? normalizeBeninPhone(rawPhone) : null;
  if (rawPhone && !phone) throw new Error('Numéro invalide : 10 chiffres commençant par 01.');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL est obligatoire.');

  const pool = new Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.users).values({ email, phone }).onConflictDoNothing();
      let [user] = await tx.select().from(schema.users).where(eq(schema.users.email, email));
      if (!user) throw new Error('Ce numéro est déjà lié à un autre compte.');
      if (!user.phone && phone) [user] = await tx.update(schema.users).set({ phone }).where(eq(schema.users.id, user.id)).returning();
      await tx
        .insert(schema.userRoles)
        .values([
          { userId: user.id, role: 'client' },
          { userId: user.id, role },
        ])
        .onConflictDoNothing();
      await tx.insert(schema.auditLogs).values({ actorId: null, action: 'role.granted', targetType: 'user', targetId: user.id, reason: 'Attribution en ligne de commande', metadata: { role, email } });
      console.log(`Rôle « ${role} » donné à ${email} (utilisateur ${user.id}).`);
    });
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
