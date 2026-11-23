import { Body, Controller, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { Errors, requireReason } from '../../common/errors';
import { normalizeBeninPhone } from '../../common/phone';
import { SettingsService } from '../../common/settings.service';
import { CreateTariffDto, DelaysDto } from '../delivery/delivery.dto';
import { DeliveryService } from '../delivery/delivery.module';
import { BREVO_KEY_FIELD, MAIL_SETTINGS_KEY, MailService, MailSettings, normalizeEmail } from '../auth/mail';
import { DepositListQuery, FedaPaySettingsDto, MailSettingsDto, TestMailDto, WalletSettingsDto } from '../wallet/wallet.dto';
import { WalletService } from '../wallet/wallet.service';

@Injectable()
export class MailSettingsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async update(dto: MailSettingsDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    let value: MailSettings;
    if (dto.provider === 'brevo') {
      const current = await this.settings.get<MailSettings>(MAIL_SETTINGS_KEY);
      const keepKey = current?.provider === 'brevo' ? (current.brevo?.apiKey ?? null) : null;
      if (!dto.brevoApiKey && !keepKey) throw Errors.badRequest('BREVO_KEY_REQUIRED', 'Saisissez la clé d’API Brevo.');
      value = {
        provider: 'brevo',
        brevo: { apiKey: dto.brevoApiKey ? this.settings.seal(dto.brevoApiKey.trim(), BREVO_KEY_FIELD) : keepKey! },
        from: normalizeEmail(dto.from),
        fromName: dto.fromName !== undefined ? dto.fromName.trim() || null : (current?.fromName ?? null),
      };
    } else {
      value = { provider: 'console' };
    }
    await this.audit.log({
      actorId: actor.id,
      action: 'settings.email_updated',
      targetType: 'settings',
      targetId: MAIL_SETTINGS_KEY,
      reason,
      ip,
      metadata: { provider: dto.provider, from: dto.from ?? null, keyChanged: Boolean(dto.brevoApiKey) },
    });
    await this.settings.set(MAIL_SETTINGS_KEY, value, actor.id);
    return this.mail.describe();
  }

  async test(rawEmail: string, actor: AuthUser, ip: string | null) {
    const email = normalizeEmail(rawEmail);
    if (!email) throw Errors.badRequest('EMAIL_INVALID', 'Adresse e-mail invalide.');
    const { provider } = await this.mail.resolve();
    await this.mail.send({ to: email, subject: 'KÓNÉCT : e-mail de test', text: 'Message de test envoyé depuis la console KÓNÉCT. Aucune action n’est nécessaire.' });
    await this.audit.log({ actorId: actor.id, action: 'settings.email_tested', targetType: 'settings', targetId: MAIL_SETTINGS_KEY, ip, metadata: { provider: provider.name } });
    return { sent: true, provider: provider.name, realEmail: provider.name !== 'console' };
  }
}

@ApiTags('Administration : réglages')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminSettingsController {
  constructor(
    private readonly mail: MailService,
    private readonly mailSettings: MailSettingsService,
    private readonly delivery: DeliveryService,
    private readonly wallet: WalletService,
  ) {}

  /* ---------- E-mails ---------- */

  @Get('settings/email')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Service d’e-mail en place (codes de connexion), sans secret' })
  getMail() {
    return this.mail.describe();
  }

  @Put('settings/email')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Choisir le service d’e-mail et enregistrer la clé Brevo ; la clé est chiffrée' })
  putMail(@Body() dto: MailSettingsDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.mailSettings.update(dto, actor, ip);
  }

  @Post('settings/email/test')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Envoyer un e-mail de test' })
  testMail(@Body() dto: TestMailDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.mailSettings.test(dto.email, actor, ip);
  }

  /* ---------- Livraison ---------- */

  @Get('delivery/tariffs')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Tarif de livraison en vigueur, historique et tarif proposé' })
  tariffs() {
    return this.delivery.tariffs();
  }

  @Post('delivery/tariffs')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Fixer un nouveau tarif de livraison ; l’historique ne se modifie jamais' })
  addTariff(@Body() dto: CreateTariffDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.delivery.addTariff(dto, actor, ip);
  }

  @Get('settings/delays')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Délais : invitation, préparation, retrait, vitesse moyenne, réclamation' })
  delays() {
    return this.delivery.delays();
  }

  @Put('settings/delays')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Modifier les délais' })
  setDelays(@Body() dto: DelaysDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.delivery.setDelays(dto, actor, ip);
  }

  /* ---------- Paiements ---------- */

  @Get('settings/fedapay')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Réglage FedaPay sans secret, et adresse de notification à déclarer chez FedaPay' })
  getFedapay() {
    return this.wallet.fedapaySettingsView();
  }

  @Put('settings/fedapay')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Enregistrer les clés FedaPay ; chiffrées, jamais renvoyées' })
  putFedapay(@Body() dto: FedaPaySettingsDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.wallet.setFedapaySettings(dto, actor, ip);
  }

  @Post('settings/fedapay/test')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Vérifier que FedaPay accepte la clé enregistrée' })
  testFedapay() {
    return this.wallet.testFedapay();
  }

  @Get('settings/wallet')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Limites des dépôts et des soldes' })
  walletLimits() {
    return this.wallet.limits();
  }

  @Put('settings/wallet')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Modifier les limites, ou suspendre les dépôts' })
  setWalletLimits(@Body() dto: WalletSettingsDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.wallet.setLimits(dto, actor, ip);
  }

  @Get('deposits')
  @RequirePermission('payments.read')
  @ApiOperation({ summary: 'Dépôts, les plus récents d’abord' })
  deposits(@Query() q: DepositListQuery) {
    return this.wallet.deposits(q);
  }

  @Post('deposits/:id/sync')
  @HttpCode(200)
  @RequirePermission('payments.read')
  @ApiOperation({ summary: 'Relire un dépôt chez FedaPay et appliquer son état' })
  syncDeposit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.wallet.adminSync(id, actor, ip);
  }

  @Get('ledger/check')
  @RequirePermission('payments.read')
  @ApiOperation({ summary: 'Contrôle comptable : livre équilibré, argent reçu face aux soldes dus' })
  ledgerCheck() {
    return this.wallet.ledgerCheck();
  }
}

