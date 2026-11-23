import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
};

/** Transforme toute erreur en réponse { error: { code, message, details } } sans exposer de détail interne. */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpErrorFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const send = (status: number, code: string, message: string, details?: unknown) =>
      res.status(status).json({ error: { code, message, ...(details === undefined ? {} : { details }) } });

    if (exception instanceof ThrottlerException) return send(429, 'RATE_LIMITED', 'Trop de requêtes. Réessayez dans un instant.');

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as { error?: { code?: string }; message?: unknown } | string;
      if (typeof body === 'object' && body?.error?.code) return res.status(status).json(body);
      if (status === 400 && typeof body === 'object' && Array.isArray(body?.message)) {
        return send(400, 'VALIDATION_FAILED', 'Certaines données envoyées sont invalides.', body.message);
      }
      const message = typeof body === 'string' ? body : Array.isArray(body?.message) ? body.message.join(', ') : String(body?.message ?? exception.message);
      return send(status, CODE_BY_STATUS[status] ?? 'HTTP_ERROR', message);
    }

    // Erreurs PostgreSQL remontées par Drizzle (dans `cause`) : contraintes violées.
    const pg = ((exception as { cause?: unknown })?.cause ?? exception) as { code?: string; constraint?: string };
    if (pg?.code === '23505') return send(409, 'DUPLICATE', 'Cette valeur existe déjà.', { constraint: pg.constraint });
    if (pg?.code === '23514') return send(400, 'CONSTRAINT_VIOLATION', 'Une règle de cohérence des données a été enfreinte.', { constraint: pg.constraint });
    if (pg?.code === '23503') return send(400, 'REFERENCE_INVALID', 'Une référence envoyée n’existe pas.', { constraint: pg.constraint });

    this.logger.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
    return send(500, 'INTERNAL_ERROR', 'Erreur interne. Réessayez plus tard.');
  }
}
