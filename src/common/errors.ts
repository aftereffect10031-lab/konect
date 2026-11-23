import { HttpException } from '@nestjs/common';

/**
 * Erreur métier au format stable { error: { code, message, details } }.
 * Les applications traduisent le code ; le message, en français, peut être affiché tel quel.
 */
export class AppError extends HttpException {
  constructor(
    status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);
    this.message = message;
  }
}

export const Errors = {
  notFound: (what: string) => new AppError(404, 'NOT_FOUND', `${what} introuvable.`),
  forbidden: (message = "Vous n'avez pas les droits pour cette action.") => new AppError(403, 'FORBIDDEN', message),
  unauthenticated: (message = 'Connexion requise.') => new AppError(401, 'UNAUTHENTICATED', message),
  badRequest: (code: string, message: string, details?: unknown) => new AppError(400, code, message, details),
  conflict: (code: string, message: string, details?: unknown) => new AppError(409, code, message, details),
  tooMany: (code: string, message: string, details?: unknown) => new AppError(429, code, message, details),
  reasonRequired: () => new AppError(400, 'REASON_REQUIRED', 'Un motif d’au moins 4 caractères est obligatoire.'),
};

export function requireReason(reason: string | undefined | null): string {
  const r = (reason ?? '').trim();
  if (r.length < 4) throw Errors.reasonRequired();
  return r;
}
