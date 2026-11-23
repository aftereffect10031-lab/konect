import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ENV, Env } from '../config/env';
import { DB, Db } from '../db/db.module';

/**
 * Durées de conservation appliquées automatiquement (reprises dans la politique de confidentialité) :
 * codes de connexion 30 jours, sessions expirées 30 jours, positions des livreurs hors course 30 jours,
 * trajets des livraisons 6 mois, notifications 12 mois.
 * Les commandes, factures, écritures et le journal restent : obligations comptables et de preuve.
 */
export const RETENTION = { otpDays: 30, sessionsDays: 30, positionsDays: 30, tracksDays: 183, notificationsDays: 365 } as const;

@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Conservation');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    if (this.env.RETENTION_INTERVAL_MS > 0) {
      this.timer = setInterval(() => void this.purge().catch((e) => this.logger.warn(`Purge : ${(e as Error).message}`)), this.env.RETENTION_INTERVAL_MS);
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async purge() {
    const r = RETENTION;
    const run = async (q: ReturnType<typeof sql>) => (await this.db.execute(q)).rowCount ?? 0;
    const out = {
      otp: await run(sql`delete from otp_challenges where created_at < now() - make_interval(days => ${r.otpDays})`),
      sessions: await run(sql`delete from refresh_tokens where expires_at < now() - make_interval(days => ${r.sessionsDays})`),
      positions: await run(sql`delete from driver_positions where recorded_at < now() - make_interval(days => ${r.positionsDays})`),
      tracks: await run(sql`delete from delivery_track where recorded_at < now() - make_interval(days => ${r.tracksDays})`),
      notifications: await run(sql`delete from notifications where created_at < now() - make_interval(days => ${r.notificationsDays})`),
    };
    if (Object.values(out).some((n) => n > 0)) this.logger.log(`Données anciennes effacées : ${JSON.stringify(out)}`);
    return out;
  }
}
