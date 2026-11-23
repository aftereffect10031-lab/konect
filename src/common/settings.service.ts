import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { ENV, Env } from '../config/env';
import { DB, Db, Exec } from '../db/db.module';
import { platformSettings } from '../db/schema';

/** Secret chiffré tel qu'il est enregistré en base. */
export interface Sealed {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export function isSealed(x: unknown): x is Sealed {
  return typeof x === 'object' && x !== null && (x as Sealed).v === 1 && typeof (x as Sealed).data === 'string';
}

/** Affiche seulement les 4 derniers caractères d'un secret. */
export function maskSecret(plain: string | null | undefined): string | null {
  if (!plain) return null;
  return `••••${plain.slice(-4)}`;
}

/**
 * Réglages modifiables depuis la console, enregistrés en base.
 * Les secrets sont chiffrés en AES-256-GCM avec une clé tirée de SETTINGS_ENCRYPTION_KEY ;
 * le nom du champ est lié au chiffré, qui ne peut donc pas être déplacé vers un autre champ.
 */
@Injectable()
export class SettingsService {
  private readonly key: Buffer;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) env: Env,
  ) {
    this.key = createHash('sha256').update(env.SETTINGS_ENCRYPTION_KEY).digest();
  }

  async get<T>(key: string, exec: Exec = this.db): Promise<T | null> {
    const [row] = await exec.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, key));
    return (row?.value as T) ?? null;
  }

  async set<T>(key: string, value: T, actorId: string | null, exec: Exec = this.db): Promise<void> {
    await exec
      .insert(platformSettings)
      .values({ key, value, updatedBy: actorId })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  }

  seal(plain: string, field: string): Sealed {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(field));
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  }

  /** Lève une erreur si le chiffré a été modifié, déplacé, ou si la clé a changé. */
  open(sealed: Sealed, field: string): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(sealed.iv, 'base64'));
    decipher.setAAD(Buffer.from(field));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
  }
}
