import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { verificationDocuments } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { FilesService, UploadedFileLike } from '../../common/files.service';
import { requiredDocTypes, SubjectType, VerificationService } from '../../common/verification.service';

export const DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

/** Dépôt des pièces de vérification, communes aux boutiques et aux livreurs. */
@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly verification: VerificationService,
  ) {}

  async submit(subject: SubjectType, subjectId: string, docType: string, file: UploadedFileLike | undefined, actorId: string, ip: string | null) {
    if (!requiredDocTypes(subject).includes(docType)) throw Errors.badRequest('DOC_TYPE_INVALID', 'Type de document inconnu.');
    const [latest] = await this.db
      .select()
      .from(verificationDocuments)
      .where(and(eq(verificationDocuments.subjectType, subject), eq(verificationDocuments.subjectId, subjectId), eq(verificationDocuments.docType, docType)))
      .orderBy(desc(verificationDocuments.createdAt))
      .limit(1);
    if (latest?.status === 'approved') {
      throw Errors.conflict('DOC_ALREADY_APPROVED', 'Ce document est déjà approuvé. Contactez le support pour le remplacer.');
    }

    const doc = await this.db.transaction(async (tx) => {
      const stored = await this.files.store(file, { ownerUserId: actorId, visibility: 'private', prefix: `verification/${subject}`, allowed: DOCUMENT_MIME_TYPES }, tx);
      // Un nouveau dépôt remplace le précédent encore en attente : l'équipe ne contrôle que la dernière version.
      if (latest?.status === 'pending') {
        await tx
          .update(verificationDocuments)
          .set({ status: 'rejected', reason: 'Remplacé par un nouveau dépôt', reviewedAt: new Date() })
          .where(eq(verificationDocuments.id, latest.id));
      }
      const [row] = await tx.insert(verificationDocuments).values({ subjectType: subject, subjectId, docType, fileId: stored.id }).returning();
      await this.audit.log(
        { actorId, action: 'verification.document_submitted', targetType: subject, targetId: subjectId, ip, metadata: { documentId: row.id, docType } },
        tx,
      );
      return row;
    });
    return { id: doc.id, docType: doc.docType, status: doc.status, createdAt: doc.createdAt };
  }

  status(subject: SubjectType, subjectId: string) {
    return this.verification.status(subject, subjectId);
  }
}
