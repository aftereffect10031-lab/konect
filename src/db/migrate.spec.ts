import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMigrationsFolder, LATEST_MIGRATION, MIGRATIONS_FOLDER } from './migrate';

describe('Dossier des évolutions de la base', () => {
  it('le dossier livré est complet et LATEST_MIGRATION suit la dernière migration', () => {
    expect(() => checkMigrationsFolder()).not.toThrow();
  });

  it('refuse un dossier drizzle/ ancien ou incomplet, avec la marche à suivre', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drizzle-'));
    try {
      expect(() => checkMigrationsFolder(dir)).toThrow(/dossier drizzle\/ complet/);
      cpSync(MIGRATIONS_FOLDER, dir, { recursive: true });
      rmSync(join(dir, `${LATEST_MIGRATION}.sql`));
      expect(() => checkMigrationsFolder(dir)).toThrow(new RegExp(`Fichiers manquants.*${LATEST_MIGRATION}`));
      writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify({ entries: [{ tag: '0009_ancienne' }] }));
      expect(() => checkMigrationsFolder(dir)).toThrow(/ancien : dernière évolution 0009_ancienne/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
