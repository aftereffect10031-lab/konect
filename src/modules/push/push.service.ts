import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import webpush from 'web-push';
import { ENV, Env } from '../../config/env';
import { DB, Db } from '../../db/db.module';
import { notifications, pushSubscriptions } from '../../db/schema';
import { Errors } from '../../common/errors';
import { isSealed, Sealed, SettingsService } from '../../common/settings.service';

export const VAPID_KEY = 'push.vapid';
const VAPID_FIELD = 'push.vapid.privateKey';

interface VapidSettings {
  publicKey: string;
  privateKey: Sealed;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export type PushSender = (target: PushTarget, payload: string, options: webpush.RequestOptions) => Promise<{ statusCode: number }>;

/**
 * Services de notification des navigateurs (Chrome et Android, Firefox, Safari et iPhone, Edge).
 * Le serveur n'envoie qu'à eux : une adresse d'abonnement ailleurs est refusée (le serveur ne doit pas servir de relais).
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^(updates\.)?push\.services\.mozilla\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** Écran à ouvrir quand on touche la notification (adresse relative à l'application, après « # »). */
export function pushUrl(kind: string, link: Record<string, unknown> | null): string {
  if (typeof link?.url === 'string' && link.url.startsWith('#/')) return link.url;
  const orderId = typeof link?.orderId === 'string' ? link.orderId : null;
  if ((kind === 'order.placed' || kind === 'order.cancelled') && orderId) return `#/b/commande/${orderId}`;
  if (kind.startsWith('mission.')) return '#/l';
  if (kind.startsWith('wallet.')) return '#/portefeuille';
  if (kind.startsWith('order.') && orderId) return `#/commande/${orderId}`;
  return '#/notifications';
}

/**
 * Notifications sur les téléphones, par le standard Web Push (clés VAPID). Chaque notification enregistrée
 * est envoyée peu après, hors de la transaction qui l'a créée : un envoi raté ne bloque jamais une commande.
 */
@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  /** Remplaçable dans les tests. */
  static sender: PushSender = (target, payload, options) => webpush.sendNotification(target, payload, options);
  private readonly logger = new Logger('Push');
  private timer: NodeJS.Timeout | null = null;
  private keys: { publicKey: string; privateKey: string } | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    if (this.env.PUSH_DISPATCH_INTERVAL_MS > 0) {
      this.timer = setInterval(() => this.dispatchOnce().catch((e) => this.logger.error(`Envoi des notifications : ${(e as Error).message}`)), this.env.PUSH_DISPATCH_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Clés VAPID : créées au premier besoin, la clé privée est chiffrée dans les réglages. */
  async vapid() {
    if (this.keys) return this.keys;
    let s = await this.settings.get<VapidSettings>(VAPID_KEY);
    if (!s || !isSealed(s.privateKey)) {
      const k = webpush.generateVAPIDKeys();
      await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${VAPID_KEY}))`);
        s = await this.settings.get<VapidSettings>(VAPID_KEY, tx);
        if (!s) {
          s = { publicKey: k.publicKey, privateKey: this.settings.seal(k.privateKey, VAPID_FIELD) };
          await this.settings.set(VAPID_KEY, s, null, tx);
        }
      });
    }
    this.keys = { publicKey: s!.publicKey, privateKey: this.settings.open(s!.privateKey, VAPID_FIELD) };
    return this.keys;
  }

  private subject() {
    const base = this.env.PUBLIC_API_URL;
    return base && base.startsWith('https://') ? base : 'https://localhost';
  }

  async subscribe(userId: string, target: PushTarget, userAgent: string | null) {
    if (!isAllowedPushEndpoint(target.endpoint)) throw Errors.badRequest('PUSH_ENDPOINT_REFUSED', 'Ce navigateur n’utilise pas un service de notification reconnu.');
    await this.db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: target.endpoint, p256dh: target.keys.p256dh, auth: target.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: target.keys.p256dh, auth: target.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null, failures: 0 } });
    return { subscribed: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
    return { subscribed: false };
  }

  async devices(userId: string) {
    const rows = await this.db
      .select({ id: pushSubscriptions.id, userAgent: pushSubscriptions.userAgent, createdAt: pushSubscriptions.createdAt, lastUsedAt: pushSubscriptions.lastUsedAt })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId));
    return rows;
  }

  /** Envoie un message à tous les téléphones d'une personne ; retire les abonnements expirés. */
  async sendToUser(userId: string, message: { title: string; body: string; url: string; tag?: string }) {
    const subs = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (!subs.length) return 0;
    const keys = await this.vapid();
    const payload = JSON.stringify(message);
    let sent = 0;
    for (const s of subs) {
      try {
        await PushService.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: 6 * 3600,
          urgency: 'high',
          vapidDetails: { subject: this.subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
        });
        sent++;
        await this.db.update(pushSubscriptions).set({ lastUsedAt: new Date(), failures: 0 }).where(eq(pushSubscriptions.id, s.id));
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
        else
          await this.db
            .update(pushSubscriptions)
            .set({ failures: sql`${pushSubscriptions.failures} + 1` })
            .where(eq(pushSubscriptions.id, s.id));
      }
    }
    // Un abonnement qui échoue sans cesse est abandonné.
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), sql`${pushSubscriptions.failures} >= 10`));
    return sent;
  }

  /**
   * Prend les notifications pas encore envoyées (verrou « skip locked » : plusieurs serveurs peuvent tourner)
   * et les envoie. Une notification de plus d'une heure n'est plus envoyée : elle reste dans l'application.
   */
  async dispatchOnce(batch = 50) {
    const claimed = await this.db.execute<{ id: string; user_id: string; kind: string; title: string; body: string; link: Record<string, unknown> | null; created_at: Date }>(sql`
      update notifications set pushed_at = now()
      where id in (select id from notifications where pushed_at is null order by created_at limit ${batch} for update skip locked)
      returning id, user_id, kind, title, body, link, created_at`);
    const fresh = claimed.rows.filter((n) => Date.now() - new Date(n.created_at).getTime() < 3_600_000);
    if (!fresh.length) return 0;
    const withDevices = new Set(
      (
        await this.db
          .selectDistinct({ userId: pushSubscriptions.userId })
          .from(pushSubscriptions)
          .where(inArray(pushSubscriptions.userId, [...new Set(fresh.map((n) => n.user_id))]))
      ).map((r) => r.userId),
    );
    let sent = 0;
    for (const n of fresh.filter((x) => withDevices.has(x.user_id))) {
      sent += await this.sendToUser(n.user_id, { title: n.title, body: n.body, url: pushUrl(n.kind, n.link), tag: n.id });
    }
    return sent;
  }

  /** Notifications déjà envoyées (pour les tests et le contrôle). */
  async pending() {
    const [r] = await this.db
      .select({ n: sql<string>`count(*)` })
      .from(notifications)
      .where(sql`${notifications.pushedAt} is null`);
    return Number(r.n);
  }
}
