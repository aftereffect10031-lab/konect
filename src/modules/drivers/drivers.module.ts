import { requireAccountType, requireTerms } from '../../common/account-type';
import { Body, Controller, Get, Inject, Injectable, Module, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import { DRIVER_DOC_TYPES, driverProfiles, driverZones, userRoles, zones } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser } from '../../common/auth/decorators';
import { Errors } from '../../common/errors';
import { formatBeninPhone, normalizeBeninPhone } from '../../common/phone';
import { DocumentsService } from '../documents/documents.service';
import { UPLOAD_HARD_LIMIT } from '../shops/shops.controller';
import { CreateDriverProfileDto, UpdateDriverProfileDto, UploadDriverDocumentDto } from './drivers.dto';

const normalizePlate = (p: string) => p.toUpperCase().replace(/\s+/g, ' ').trim();

@Injectable()
export class DriversService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly documents: DocumentsService,
  ) {}

  private async checkZones(codes: string[]) {
    const unique = [...new Set(codes)];
    const found = await this.db.select({ code: zones.code }).from(zones).where(and(inArray(zones.code, unique), eq(zones.active, true)));
    if (found.length !== unique.length) throw Errors.badRequest('ZONE_NOT_SERVED', 'Une des zones choisies n’est pas desservie.');
    return unique;
  }

  private payoutOrFail(raw: string) {
    const phone = normalizeBeninPhone(raw);
    if (!phone) throw Errors.badRequest('PHONE_INVALID', 'Numéro Mobile Money invalide : 10 chiffres commençant par 01.');
    return phone;
  }

  private async setZones(tx: Exec, driverId: string, codes: string[]) {
    await tx.delete(driverZones).where(eq(driverZones.driverId, driverId));
    await tx.insert(driverZones).values(codes.map((zoneCode) => ({ driverId, zoneCode })));
  }

  async create(userId: string, dto: CreateDriverProfileDto, ip: string | null) {
    const zoneCodes = await this.checkZones([dto.homeZoneCode, ...dto.zones]);
    const payoutNumber = this.payoutOrFail(dto.payoutNumber);
    await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(driverProfiles)
        .values({ userId, vehicleType: dto.vehicleType, plate: normalizePlate(dto.plate), homeZoneCode: dto.homeZoneCode, payoutMethod: dto.payoutMethod, payoutNumber })
        .onConflictDoNothing()
        .returning();
      if (!inserted.length) throw Errors.conflict('DRIVER_PROFILE_EXISTS', 'Vous avez déjà un profil livreur.');
      await this.setZones(tx, userId, zoneCodes);
      await tx.insert(userRoles).values({ userId, role: 'driver' }).onConflictDoNothing();
      await this.audit.log({ actorId: userId, action: 'driver.profile_created', targetType: 'driver', targetId: userId, ip }, tx);
    });
    return this.get(userId);
  }

  async get(userId: string) {
    const [p] = await this.db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    if (!p) throw Errors.notFound('Profil livreur');
    const zoneRows = await this.db
      .select({ code: zones.code, name: zones.name })
      .from(driverZones)
      .innerJoin(zones, eq(zones.code, driverZones.zoneCode))
      .where(eq(driverZones.driverId, userId))
      .orderBy(asc(zones.position));
    return {
      vehicleType: p.vehicleType,
      plate: p.plate,
      homeZoneCode: p.homeZoneCode,
      zones: zoneRows,
      payoutMethod: p.payoutMethod,
      payoutNumber: formatBeninPhone(p.payoutNumber),
      verified: Boolean(p.verifiedAt),
      verifiedAt: p.verifiedAt,
      // Phase 4 : un livreur ne recevra des courses qu'une fois vérifié.
      canReceiveMissions: Boolean(p.verifiedAt),
      verification: await this.documents.status('driver', userId),
    };
  }

  async update(userId: string, dto: UpdateDriverProfileDto, ip: string | null) {
    const [p] = await this.db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    if (!p) throw Errors.notFound('Profil livreur');
    const plate = dto.plate !== undefined ? normalizePlate(dto.plate) : undefined;
    const vehicleChanged = (dto.vehicleType !== undefined && dto.vehicleType !== p.vehicleType) || (plate !== undefined && plate !== p.plate);
    if (p.verifiedAt && vehicleChanged) {
      throw Errors.conflict('VEHICLE_LOCKED', 'Votre véhicule a été vérifié. Pour en changer, contactez le support : une nouvelle vérification sera nécessaire.');
    }
    const zoneCodes = dto.zones || dto.homeZoneCode ? await this.checkZones([dto.homeZoneCode ?? p.homeZoneCode, ...(dto.zones ?? [])]) : null;
    const payoutNumber = dto.payoutNumber !== undefined ? this.payoutOrFail(dto.payoutNumber) : undefined;
    const payoutChanged = (payoutNumber !== undefined && payoutNumber !== p.payoutNumber) || (dto.payoutMethod !== undefined && dto.payoutMethod !== p.payoutMethod);

    await this.db.transaction(async (tx) => {
      await tx
        .update(driverProfiles)
        .set({
          ...(dto.vehicleType !== undefined && { vehicleType: dto.vehicleType }),
          ...(plate !== undefined && { plate }),
          ...(dto.homeZoneCode !== undefined && { homeZoneCode: dto.homeZoneCode }),
          ...(dto.payoutMethod !== undefined && { payoutMethod: dto.payoutMethod }),
          ...(payoutNumber !== undefined && { payoutNumber }),
          updatedAt: new Date(),
        })
        .where(eq(driverProfiles.userId, userId));
      if (dto.zones && zoneCodes) await this.setZones(tx, userId, zoneCodes);
      await this.audit.log(
        { actorId: userId, action: payoutChanged ? 'driver.payout_changed' : 'driver.profile_updated', targetType: 'driver', targetId: userId, ip, metadata: { fields: Object.keys(dto) } },
        tx,
      );
      if (payoutChanged) {
        // Le changement de compte de versement est une cible classique de fraude : l'utilisateur est toujours prévenu.
        await this.notifications.notify(
          { userId, kind: 'security.payout_changed', title: 'Compte de versement modifié', body: 'Si vous n’êtes pas à l’origine de ce changement, contactez le support immédiatement.' },
          tx,
        );
      }
    });
    return this.get(userId);
  }

  async requireProfile(userId: string) {
    const [p] = await this.db.select({ id: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.userId, userId));
    if (!p) throw Errors.badRequest('DRIVER_PROFILE_REQUIRED', 'Créez d’abord votre profil livreur.');
  }
}

@ApiTags('Livreur')
@ApiBearerAuth()
@Controller('driver')
export class DriversController {
  constructor(
    private readonly drivers: DriversService,
    private readonly documents: DocumentsService,
  ) {}

  @Post('profile')
  @ApiOperation({ summary: 'Devenir livreur : véhicule, zones, compte de versement' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDriverProfileDto, @ClientIp() ip: string | null) {
    requireAccountType(user, 'driver');
    requireTerms(user);
    return this.drivers.create(user.id, dto, ip);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Mon profil livreur et l’état de ma vérification' })
  get(@CurrentUser() user: AuthUser) {
    return this.drivers.get(user.id);
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Modifier mon profil ; le véhicule est verrouillé après vérification' })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateDriverProfileDto, @ClientIp() ip: string | null) {
    return this.drivers.update(user.id, dto, ip);
  }

  @Get('documents')
  @ApiOperation({ summary: 'Mes pièces de vérification' })
  async listDocuments(@CurrentUser() user: AuthUser) {
    await this.drivers.requireProfile(user.id);
    return this.documents.status('driver', user.id);
  }

  @Post('documents')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'docType'],
      properties: { file: { type: 'string', format: 'binary' }, docType: { type: 'string', enum: [...DRIVER_DOC_TYPES] } },
    },
  })
  @UseInterceptors(FileInterceptor('file', UPLOAD_HARD_LIMIT))
  @ApiOperation({ summary: 'Déposer une pièce : JPEG, PNG, WebP ou PDF' })
  async upload(
    @CurrentUser() user: AuthUser,
    @Body() dto: UploadDriverDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ClientIp() ip: string | null,
  ) {
    await this.drivers.requireProfile(user.id);
    return this.documents.submit('driver', user.id, dto.docType, file, user.id, ip);
  }
}

@Module({ controllers: [DriversController], providers: [DriversService, DocumentsService] })
export class DriversModule {}
