import 'reflect-metadata';
import { createApp } from './app';
import { loadDotEnv } from './config/dotenv';
import { loadEnv } from './config/env';

async function bootstrap() {
  loadDotEnv();
  const env = loadEnv();
  const app = await createApp(env);
  await app.listen(env.PORT, '0.0.0.0');
}

bootstrap().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
