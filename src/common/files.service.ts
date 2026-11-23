import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { ENV, Env } from '../config/env';
import { DB, Db, Exec } from '../db/db.module';
import { fileBlobs, files } from '../db/schema';
import { AppError, Errors } from './errors';

export abstract class StorageDriver {
  abstract put(key: string, body: Buffer, mimeType: string): Promise<void>;
  abstract read(key: string): Promise<Buffer>;
}

/** Disque local, pour le développement et les tests. */
export class LocalStorageDriver extends StorageDriver {
  private readonly root: string;
  constructor(dir: string) {
    super();
    this.root = resolve(dir);
  }
  private path(key: string) {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root)) throw new Error('Clé de stockage invalide');
    return p;
  }
  async put(key: string, body: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  async read(key: string) {
    return readFile(this.path(key));
  }
}

/**
 * Dans la base PostgreSQL elle-même : pour les hébergeurs dont le disque s'efface à chaque redémarrage (Render…).
 * Rien d'autre à louer ni à régler, et les photos sont dans les sauvegardes de la base.
 */
export class DatabaseStorageDriver extends StorageDriver {
  constructor(private readonly db: Db) {
    super();
  }
  async put(key: string, body: Buffer) {
    await this.db.insert(fileBlobs).values({ storageKey: key, body }).onConflictDoUpdate({ target: fileBlobs.storageKey, set: { body } });
  }
  async read(key: string) {
    const [row] = await this.db.select({ body: fileBlobs.body }).from(fileBlobs).where(eq(fileBlobs.storageKey, key)).limit(1);
    if (!row) throw new Error('Contenu du fichier introuvable');
    return Buffer.from(row.body);
  }
}

/** Stockage objet compatible S3 (AWS, Scaleway, MinIO…). Non exercé par les tests automatiques. */
export class S3StorageDriver extends StorageDriver {
  private readonly client: S3Client;
  constructor(private readonly env: Env) {
    super();
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: Boolean(env.S3_ENDPOINT),
      credentials:
        env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } : undefined,
    });
  }
  async put(key: string, body: Buffer, mimeType: string) {
    await this.client.send(new PutObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key, Body: body, ContentType: mimeType }));
  }
  async read(key: string) {
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.env.S3_BUCKET, Key: key }));
    return Buffer.from(await out.Body!.transformToByteArray());
  }
}

export const STORAGE = Symbol('STORAGE');

/** Types acceptés, reconnus par leurs premiers octets et non par l'extension déclarée. */
const SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: 'image/jpeg', ext: '.jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: '.png', test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: '.webp', test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { mime: 'application/pdf', ext: '.pdf', test: (b) => b.length > 4 && b.toString('ascii', 0, 5) === '%PDF-' },
];

export function sniffMime(buffer: Buffer): { mime: string; ext: string } | null {
  const hit = SIGNATURES.find((s) => s.test(buffer));
  return hit ? { mime: hit.mime, ext: hit.ext } : null;
}

export interface UploadedFileLike {
  buffer: Buffer;
  originalname: string;
  size: number;
}

@Injectable()
export class FilesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: StorageDriver,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Enregistre un fichier après contrôle de taille et de type réel. */
  async store(
    file: UploadedFileLike | undefined,
    opts: { ownerUserId: string; visibility: 'public' | 'private'; prefix: string; allowed: string[] },
    exec: Exec = this.db,
  ) {
    if (!file?.buffer?.length) throw Errors.badRequest('FILE_REQUIRED', 'Ajoutez un fichier.');
    if (file.size > this.env.UPLOAD_MAX_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', `Fichier trop lourd : ${Math.round(this.env.UPLOAD_MAX_BYTES / 1024 / 1024)} Mo au plus.`);
    }
    const sniffed = sniffMime(file.buffer);
    if (!sniffed || !opts.allowed.includes(sniffed.mime)) {
      throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', `Type de fichier refusé. Types acceptés : ${opts.allowed.join(', ')}.`);
    }
    const now = new Date();
    const key = `${opts.prefix}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${sniffed.ext}`;
    await this.storage.put(key, file.buffer, sniffed.mime);
    const [row] = await exec
      .insert(files)
      .values({
        storageKey: key,
        originalName: (file.originalname || 'fichier').slice(0, 200),
        mimeType: sniffed.mime,
        sizeBytes: file.size,
        ownerUserId: opts.ownerUserId,
        visibility: opts.visibility,
      })
      .returning();
    return row;
  }

  async get(fileId: string) {
    const [row] = await this.db.select().from(files).where(eq(files.id, fileId)).limit(1);
    if (!row) throw Errors.notFound('Fichier');
    return { meta: row, body: await this.storage.read(row.storageKey) };
  }
}

export function storageFactory(env: Env, db: Db): StorageDriver {
  if (env.STORAGE_DRIVER === 's3') return new S3StorageDriver(env);
  if (env.STORAGE_DRIVER === 'database') return new DatabaseStorageDriver(db);
  return new LocalStorageDriver(env.STORAGE_LOCAL_DIR);
}
