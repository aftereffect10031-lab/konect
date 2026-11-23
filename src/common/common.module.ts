import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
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
    { provide: STORAGE, inject: [ENV], useFactory: (env: Env) => storageFactory(env) },
  ],
  exports: [AuditService, NotificationsService, FilesService, VerificationService, SettingsService],
})
export class CommonModule {}
