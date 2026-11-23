import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DB, Db, Exec } from '../db/db.module';
import { DRIVER_DOC_TYPES, driverProfiles, SHOP_DOC_TYPES, shops, verificationDocuments } from '../db/schema';

export type SubjectType = 'shop' | 'driver';

export const DOC_LABELS: Record<string, string> = {
  manager_id: 'Pièce d’identité du gérant',
  trade_register: 'Registre du commerce',
  address_proof: 'Justificatif d’adresse de la boutique',
  identity: 'Pièce d’identité',
  driving_licence: 'Permis de conduire',
  vehicle_registration: 'Carte grise du véhicule',
  insurance: 'Assurance en cours de validité',
};

export function requiredDocTypes(subject: SubjectType): readonly string[] {
  return subject === 'shop' ? SHOP_DOC_TYPES : DRIVER_DOC_TYPES;
}

export interface DocumentState {
  type: string;
  label: string;
  status: 'missing' | 'pending' | 'approved' | 'rejected';
  documentId?: string;
  reason?: string | null;
  submittedAt?: Date;
}

/**
 * Vérification d'identité, distincte du niveau TRUST.
 * Un sujet est vérifié quand le dernier document déposé pour chaque type exigé est approuvé.
 */
@Injectable()
export class VerificationService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async status(subject: SubjectType, subjectId: string, exec: Exec = this.db): Promise<{ complete: boolean; documents: DocumentState[] }> {
    const latest = await exec
      .selectDistinctOn([verificationDocuments.docType])
      .from(verificationDocuments)
      .where(and(eq(verificationDocuments.subjectType, subject), eq(verificationDocuments.subjectId, subjectId)))
      .orderBy(verificationDocuments.docType, desc(verificationDocuments.createdAt));
    const documents = requiredDocTypes(subject).map<DocumentState>((type) => {
      const d = latest.find((r) => r.docType === type);
      return d
        ? { type, label: DOC_LABELS[type], status: d.status as DocumentState['status'], documentId: d.id, reason: d.reason, submittedAt: d.createdAt }
        : { type, label: DOC_LABELS[type], status: 'missing' };
    });
    return { complete: documents.every((d) => d.status === 'approved'), documents };
  }

  /** Pose la date de vérification quand tous les documents exigés sont approuvés. Ne la retire jamais automatiquement. */
  async refresh(subject: SubjectType, subjectId: string, exec: Exec = this.db): Promise<{ newlyVerified: boolean }> {
    const { complete } = await this.status(subject, subjectId, exec);
    if (!complete) return { newlyVerified: false };
    const updated =
      subject === 'shop'
        ? await exec.update(shops).set({ verifiedAt: new Date() }).where(and(eq(shops.id, subjectId), isNull(shops.verifiedAt))).returning({ id: shops.id })
        : await exec
            .update(driverProfiles)
            .set({ verifiedAt: new Date() })
            .where(and(eq(driverProfiles.userId, subjectId), isNull(driverProfiles.verifiedAt)))
            .returning({ id: driverProfiles.userId });
    return { newlyVerified: updated.length > 0 };
  }
}
