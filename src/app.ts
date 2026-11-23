import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { Env } from './config/env';
import { HttpErrorFilter } from './common/http-error.filter';

/** Construit l'application avec toute sa configuration HTTP. Utilisé par le serveur et par les tests. */
export async function createApp(env: Env, opts: { logger?: boolean } = {}): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
    bufferLogs: opts.logger !== false,
    // Corps brut conservé : la signature des notifications FedaPay se vérifie sur les octets reçus.
    rawBody: true,
    logger: opts.logger === false ? false : undefined,
  });
  if (opts.logger !== false) app.useLogger(app.get(Logger));
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Tuiles de carte OpenStreetMap pour le suivi des livreurs ; photos servies par l'API.
          'img-src': ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org'],
          'connect-src': ["'self'"],
          'script-src': ["'self'"],
        },
      },
      // Les photos de produits doivent s'afficher dans les aperçus des réseaux sociaux.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  // Application web installable, servie à /app ; la racine mène à la page d'accueil, /console à la console de l'équipe.
  app.useStaticAssets(join(__dirname, '..', 'web'), { prefix: '/app', index: 'index.html', maxAge: env.NODE_ENV === 'production' ? '1h' : 0 });
  const go = (to: string) => (_req: unknown, res: unknown) => (res as { redirect: (u: string) => void }).redirect(to);
  app.getHttpAdapter().get('/', go('/app/accueil.html'));
  app.getHttpAdapter().get('/console', go('/app/console.html'));
  // Adresses courtes des pages légales (fiche Google Play : confidentialité, suppression de compte) et de l'application Android.
  for (const page of ['cgu', 'cgv', 'confidentialite', 'mentions-legales', 'suppression-compte']) app.getHttpAdapter().get(`/${page}`, go(`/app/${page}.html`));
  app.getHttpAdapter().get('/android', go('/app/KONECT.apk'));
  // Lien entre le domaine et l'application publiée sur Google Play (Trusted Web Activity), si elle est déclarée.
  const fingerprints = env.ANDROID_CERT_SHA256.split(',').map((f) => f.trim().toUpperCase()).filter(Boolean);
  if (env.ANDROID_PACKAGE && fingerprints.length) {
    const links = [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: env.ANDROID_PACKAGE, sha256_cert_fingerprints: fingerprints } }];
    app.getHttpAdapter().get('/.well-known/assetlinks.json', (_req: unknown, res: unknown) => (res as { json: (b: unknown) => void }).json(links));
  }
  app.useBodyParser('json', { limit: '200kb' });

  const origins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
  app.enableCors({ origin: origins.length ? origins : false, credentials: false, maxAge: 600 });

  app.setGlobalPrefix('v1', {
    exclude: [
      { path: 'p/:id', method: RequestMethod.GET },
      { path: 's/:slug', method: RequestMethod.GET },
    ],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, stopAtFirstError: false }));
  app.useGlobalFilters(new HttpErrorFilter());
  app.enableShutdownHooks();

  if (env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('API KÓNÉCT')
      .setDescription(
        'Phases 3 et 4 : comptes, boutiques, équipes, vérification, catalogue, marketplace, livreurs, administration, codes de connexion par e-mail (Brevo), tarif de livraison, portefeuille FedaPay. ' +
          'Erreurs au format { error: { code, message, details } }. Montants en FCFA entiers.',
      )
      .setVersion('0.5.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config), { jsonDocumentUrl: 'docs/openapi.json' });
  }
  return app;
}
