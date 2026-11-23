import { existsSync } from 'node:fs';

/** Charge le fichier .env s'il existe. Les variables déjà définies dans l'environnement restent prioritaires. */
export function loadDotEnv(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
