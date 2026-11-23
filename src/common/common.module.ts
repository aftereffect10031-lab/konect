import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { DB, Db } from '../db/db.module';
import { AuditService, NotificationsService } from './audit.service';
import { FilesService, STORAGE, storageFactory } from './files.service';
import { RetentionService } from './retention';
import { SettingsService } from './settings.service';
import { VerificationService } from './verification.service';

@Global()
@Module({
  providers: [
    AuditService,
    NotificationsService,
    FilesService,
    VerificationService,
    SettingsService,
    RetentionService,
    { provide: STORAGE, inject: [ENV, DB], useFactory: (env: Env, db: Db) => storageFactory(env, db) },
  ],
  exports: [AuditService, NotificationsService, FilesService, VerificationService, SettingsService],
})
export class CommonModule {}
