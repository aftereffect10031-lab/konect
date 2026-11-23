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
import { SMS_SETTINGS_KEY, SmsService, SmsSettings, TWILIO_TOKEN_FIELD } from '../auth/sms';
import { DepositListQuery, FedaPaySettingsDto, SmsSettingsDto, TestSmsDto, WalletSettingsDto } from '../wallet/wallet.dto';
import { WalletService } from '../wallet/wallet.service';

@Injectable()
export class SmsSettingsService {
  constructor(
    private readonly settings: SettingsService,
    private readonly sms: SmsService,
    private readonly audit: AuditService,
  ) {}

  async update(dto: SmsSettingsDto, actor: AuthUser, ip: string | null) {
    const reason = requireReason(dto.reason);
    let value: SmsSettings;
    if (dto.provider === 'twilio') {
      const current = await this.settings.get<SmsSettings>(SMS_SETTINGS_KEY);
      const keepToken = current?.provider === 'twilio' && current.twilio?.accountSid === dto.twilioAccountSid ? (current.twilio?.authToken ?? null) : null;
      if (!dto.twilioAuthToken && !keepToken) throw Errors.badRequest('TWILIO_TOKEN_REQUIRED', 'Saisissez le jeton d’authentification Twilio de ce compte.');
      if (!dto.twilioFrom && !dto.twilioMessagingServiceSid) {
        throw Errors.badRequest('TWILIO_SENDER_REQUIRED', 'Indiquez un nom d’expéditeur ou un service de messagerie Twilio.');
      }
      value = {
        provider: 'twilio',
        twilio: {
          accountSid: dto.twilioAccountSid!,
          authToken: dto.twilioAuthToken ? this.settings.seal(dto.twilioAuthToken, TWILIO_TOKEN_FIELD) : keepToken!,
          from: dto.twilioFrom?.trim() || null,
          messagingServiceSid: dto.twilioMessagingServiceSid || null,
        },
      };
    } else {
      value = { provider: 'console' };
    }
    await this.audit.log({
      actorId: actor.id,
      action: 'settings.sms_updated',
      targetType: 'settings',
      targetId: SMS_SETTINGS_KEY,
      reason,
      ip,
      metadata: { provider: dto.provider, accountSid: dto.twilioAccountSid ?? null, tokenChanged: Boolean(dto.twilioAuthToken), from: dto.twilioFrom ?? null },
    });
    await this.settings.set(SMS_SETTINGS_KEY, value, actor.id);
    return this.sms.describe();
  }

  async test(rawPhone: string, actor: AuthUser, ip: string | null) {
    const phone = normalizeBeninPhone(rawPhone);
    if (!phone) throw Errors.badRequest('PHONE_INVALID', 'Numéro invalide : 10 chiffres commençant par 01.');
    const { provider } = await this.sms.resolve();
    await this.sms.send(phone, 'KÓNÉCT : message de test envoyé depuis la console. Aucune action n’est nécessaire.');
    await this.audit.log({ actorId: actor.id, action: 'settings.sms_tested', targetType: 'settings', targetId: SMS_SETTINGS_KEY, ip, metadata: { provider: provider.name } });
    return { sent: true, provider: provider.name, realSms: provider.name !== 'console' };
  }
}

@ApiTags('Administration : réglages')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminSettingsController {
  constructor(
    private readonly sms: SmsService,
    private readonly smsSettings: SmsSettingsService,
    private readonly delivery: DeliveryService,
    private readonly wallet: WalletService,
  ) {}

  /* ---------- SMS ---------- */

  @Get('settings/sms')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Fournisseur SMS en service, sans secret' })
  getSms() {
    return this.sms.describe();
  }

  @Put('settings/sms')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Choisir le fournisseur SMS et enregistrer le compte Twilio ; le jeton est chiffré' })
  putSms(@Body() dto: SmsSettingsDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.smsSettings.update(dto, actor, ip);
  }

  @Post('settings/sms/test')
  @HttpCode(200)
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Envoyer un SMS de test' })
  testSms(@Body() dto: TestSmsDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.smsSettings.test(dto.phone, actor, ip);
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

