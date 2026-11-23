import { Errors } from './errors';

/** Identifiant lisible d'une boutique : « Karité & Co » devient « karite-et-co ». */
export function slugify(input: string): string {
  const slug = input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || 'boutique';
}

export interface Cursor {
  t: string;
  id: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}

export function decodeCursor(raw?: string): Cursor | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof value?.t === 'string' && typeof value?.id === 'string' && !Number.isNaN(Date.parse(value.t))) return value;
  } catch {
    /* curseur illisible */
  }
  throw Errors.badRequest('INVALID_CURSOR', 'Curseur de pagination invalide.');
}

export function pageLimit(n?: number): number {
  return Math.min(100, Math.max(1, Math.trunc(n ?? 20)));
}

/** Échappe % et _ pour une recherche ILIKE. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export function discountPercent(price: number, compareAt: number | null): number | null {
  if (!compareAt || compareAt <= price) return null;
  return Math.round((1 - price / compareAt) * 100);
}
