/**
 * Numéros béninois. Depuis la migration de la numérotation fin 2024, un numéro compte 10 chiffres et commence par 01.
 * Formes acceptées : « 01 97 12 34 56 », « 0197123456 », « +229 01 97 12 34 56 », « 002290197123456 ».
 * Forme enregistrée : « +2290197123456 ».
 */
export function normalizeBeninPhone(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  let digits = raw.replace(/[\s.\-()]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('00229')) digits = digits.slice(5);
  else if (digits.startsWith('229') && digits.length === 13) digits = digits.slice(3);
  if (!/^01\d{8}$/.test(digits)) return null;
  return `+229${digits}`;
}

/** « +2290197123456 » devient « +229 01 97 12 34 56 ». */
export function formatBeninPhone(e164: string): string;
export function formatBeninPhone(e164: string | null | undefined): string | null;
export function formatBeninPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  return e164.replace(/^\+229(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '+229 $1 $2 $3 $4 $5');
}
