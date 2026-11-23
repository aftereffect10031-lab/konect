import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { DB, Db, Exec } from '../db/db.module';
import { auditLogs, notifications, userRoles } from '../db/schema';

export interface AuditEntry {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

/** Journal d'audit en ajout seul : un déclencheur PostgreSQL refuse toute modification ou suppression. */
@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async log(entry: AuditEntry, exec: Exec = this.db): Promise<void> {
    await exec.insert(auditLogs).values({ ...entry, reason: entry.reason ?? null, metadata: entry.metadata ?? {}, ip: entry.ip ?? null });
  }
}

export interface NotificationInput {
  userId: string;
  kind: string;
  title: string;
  body: string;
  link?: Record<string, unknown> | null;
}

/** Notifications enregistrées en base ; le module push les envoie ensuite sur les téléphones abonnés. */
@Injectable()
export class NotificationsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async notify(input: NotificationInput, exec: Exec = this.db): Promise<void> {
    await exec.insert(notifications).values({ ...input, link: input.link ?? null });
  }

  /** Prévient toute l'équipe qui a l'un de ces rôles (par exemple admin et finance pour un versement). */
  async notifyRoles(roles: readonly string[], input: Omit<NotificationInput, 'userId'>, exec: Exec = this.db): Promise<void> {
    const staff = await exec.selectDistinct({ userId: userRoles.userId }).from(userRoles).where(inArray(userRoles.role, [...roles]));
    for (const s of staff) await this.notify({ ...input, userId: s.userId }, exec);
  }
}
