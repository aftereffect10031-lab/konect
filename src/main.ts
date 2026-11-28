import 'reflect-metadata';
import { createApp } from './app';
import { loadDotEnv } from './config/dotenv';
import { loadEnv } from './config/env';
import { prepareDatabase } from './db/prepare';

async function bootstrap() {
  loadDotEnv();
  const env = loadEnv();
  // La base est mise à jour avant d'accepter des requêtes, quelle que soit la commande de démarrage de l'hébergeur.
  await prepareDatabase(env.DATABASE_URL, env.FIRST_ADMIN_EMAIL, env.FIRST_ADMIN_PHONE);
  const app = await createApp(env);
  await app.listen(env.PORT, '0.0.0.0');
}

bootstrap().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
