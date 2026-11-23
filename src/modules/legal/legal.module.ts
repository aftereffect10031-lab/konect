import { Body, Controller, Get, Inject, Injectable, Module, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { AuditService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, Public, RequirePermission } from '../../common/auth/decorators';
import { SettingsService } from '../../common/settings.service';
import { DB, Db } from '../../db/db.module';

export const LEGAL_KEY = 'legal.info';

/** Version des conditions d'utilisation en vigueur par défaut ; à changer dans la console quand le texte change. */
export const DEFAULT_TERMS_VERSION = '2026-11';

export interface LegalInfo {
  /** Raison sociale ou nom de l'entrepreneur */
  companyName: string | null;
  legalForm: string | null;
  rccm: string | null;
  ifu: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  /** Directeur ou directrice de la publication */
  director: string | null;
  hostName: string | null;
  hostAddress: string | null;
  /** Numéro du récépissé de déclaration auprès de l'APDP, une fois obtenu */
  apdpReference: string | null;
  termsVersion: string;
  updatedAt: string | null;
}

const EMPTY: LegalInfo = {
  companyName: null,
  legalForm: null,
  rccm: null,
  ifu: null,
  address: null,
  phone: null,
  email: null,
  director: null,
  hostName: null,
  hostAddress: null,
  apdpReference: null,
  termsVersion: DEFAULT_TERMS_VERSION,
  updatedAt: null,
};

export class LegalInfoDto {
  @IsOptional() @IsString() @Length(0, 120) companyName?: string;
  @IsOptional() @IsString() @Length(0, 60) legalForm?: string;
  @IsOptional() @IsString() @Length(0, 60) rccm?: string;
  @IsOptional() @Matches(/^(\d{13})?$/, { message: 'L’IFU compte 13 chiffres.' }) ifu?: string;
  @IsOptional() @IsString() @Length(0, 200) address?: string;
  @IsOptional() @IsString() @Length(0, 30) phone?: string;
  @IsOptional() @Matches(/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, { message: 'Adresse e-mail invalide.' }) email?: string;
  @IsOptional() @IsString() @Length(0, 120) director?: string;
  @IsOptional() @IsString() @Length(0, 120) hostName?: string;
  @IsOptional() @IsString() @Length(0, 200) hostAddress?: string;
  @IsOptional() @IsString() @Length(0, 80) apdpReference?: string;
  /** Changer la version demande à chacun d'accepter à nouveau les conditions à sa prochaine visite. */
  @IsOptional() @Matches(/^([0-9A-Za-z._-]{1,20})?$/, { message: 'Version : lettres, chiffres, point ou tiret.' }) termsVersion?: string;
  /** Motif du changement, inscrit au journal */
  @IsOptional() @IsString() @Length(0, 300) reason?: string;
}

@Injectable()
export class LegalService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async info(): Promise<LegalInfo> {
    return { ...EMPTY, ...((await this.settings.get<Partial<LegalInfo>>(LEGAL_KEY)) ?? {}) };
  }

  async termsVersion(): Promise<string> {
    return (await this.info()).termsVersion;
  }

  /** Ce que les pages publiques affichent ; `complete` dit si les mentions obligatoires sont renseignées. */
  async publicInfo() {
    const i = await this.info();
    return { ...i, complete: Boolean(i.companyName && i.address && (i.phone || i.email) && i.director && i.hostName) };
  }

  async save(actor: AuthUser, dto: LegalInfoDto, ip: string | null) {
    const current = await this.info();
    const clean = (v: string | undefined, old: string | null) => (v === undefined ? old : v.trim() || null);
    const next: LegalInfo = {
      companyName: clean(dto.companyName, current.companyName),
      legalForm: clean(dto.legalForm, current.legalForm),
      rccm: clean(dto.rccm, current.rccm),
      ifu: clean(dto.ifu, current.ifu),
      address: clean(dto.address, current.address),
      phone: clean(dto.phone, current.phone),
      email: clean(dto.email, current.email),
      director: clean(dto.director, current.director),
      hostName: clean(dto.hostName, current.hostName),
      hostAddress: clean(dto.hostAddress, current.hostAddress),
      apdpReference: clean(dto.apdpReference, current.apdpReference),
      termsVersion: dto.termsVersion?.trim() || current.termsVersion,
      updatedAt: new Date().toISOString(),
    };
    await this.db.transaction(async (tx) => {
      await this.settings.set(LEGAL_KEY, next, actor.id, tx);
      await this.audit.log(
        {
          actorId: actor.id,
          action: 'settings.legal',
          targetType: 'settings',
          targetId: LEGAL_KEY,
          reason: dto.reason?.trim() || null,
          ip,
          metadata: { termsVersion: next.termsVersion, versionChanged: next.termsVersion !== current.termsVersion },
        },
        tx,
      );
    });
    return this.publicInfo();
  }
}

@ApiTags('Informations légales')
@Controller()
export class LegalController {
  constructor(private readonly legal: LegalService) {}

  @Get('legal')
  @Public()
  @ApiOperation({ summary: 'Éditeur, hébergeur et version des conditions : affichés par les pages légales' })
  get() {
    return this.legal.publicInfo();
  }

  @Put('admin/settings/legal')
  @ApiBearerAuth()
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Renseigner les mentions légales et la version des conditions d’utilisation' })
  save(@CurrentUser() u: AuthUser, @Body() dto: LegalInfoDto, @ClientIp() ip: string | null) {
    return this.legal.save(u, dto, ip);
  }
}

@Module({ controllers: [LegalController], providers: [LegalService], exports: [LegalService] })
export class LegalModule {}
