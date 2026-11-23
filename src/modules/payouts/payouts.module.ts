import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { AuthUser, ClientIp, CurrentUser, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { Errors } from '../../common/errors';
import { DB, Db } from '../../db/db.module';
import { driverProfiles } from '../../db/schema';
import { DeliveryModule } from '../delivery/delivery.module';
import { ShopAccessService } from '../shops/shop-access.service';
import { ShopsModule } from '../shops/shops.module';
import { WalletModule } from '../wallet/wallet.module';
import { ClientWithdrawalDto, ManualPayoutDto, PayoutListQuery, PayoutReasonDto, PayoutRequestDto, PayoutSettingsDto } from './payouts.dto';
import { PayoutsService } from './payouts.service';

@ApiTags('Versements')
@ApiBearerAuth()
@Controller('shops/:shopId')
export class ShopPayoutsController {
  constructor(
    private readonly payouts: PayoutsService,
    private readonly access: ShopAccessService,
  ) {}

  @Get('funds')
  @ApiOperation({ summary: 'Solde de la boutique : total, retenu pendant le délai de réclamation, disponible pour un versement' })
  async funds(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(shopId, user.id, 'payouts.read');
    return this.payouts.funds({ type: 'shop', shopId });
  }

  @Get('payouts')
  @ApiOperation({ summary: 'Versements de la boutique, les plus récents d’abord' })
  async list(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() user: AuthUser, @Query() q: PayoutListQuery) {
    await this.access.require(shopId, user.id, 'payouts.read');
    return this.payouts.listFor({ type: 'shop', shopId }, q.limit);
  }

  @Post('payouts')
  @ApiOperation({ summary: 'Demander le versement du solde disponible sur un compte Mobile Money (propriétaire ou comptable)' })
  async request(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() user: AuthUser, @Body() dto: PayoutRequestDto, @ClientIp() ip: string | null) {
    await this.access.require(shopId, user.id, 'payouts.request');
    return this.payouts.request({ type: 'shop', shopId }, user, dto, ip);
  }

  @Post('payouts/:payoutId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retirer une demande pas encore traitée ; l’argent revient au solde' })
  async cancel(@Param('shopId', ParseUUIDPipe) shopId: string, @Param('payoutId', ParseUUIDPipe) payoutId: string, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    await this.access.require(shopId, user.id, 'payouts.request');
    return this.payouts.cancel({ type: 'shop', shopId }, payoutId, user, ip);
  }
}

@ApiTags('Versements')
@ApiBearerAuth()
@Controller('driver')
export class DriverPayoutsController {
  constructor(
    private readonly payouts: PayoutsService,
    @Inject(DB) private readonly db: Db,
  ) {}

  private async needProfile(userId: string) {
    const [p] = await this.db.select({ userId: driverProfiles.userId }).from(driverProfiles).where(eq(driverProfiles.userId, userId));
    if (!p) throw Errors.badRequest('DRIVER_PROFILE_REQUIRED', 'Créez d’abord votre profil livreur.');
  }

  @Get('funds')
  @ApiOperation({ summary: 'Mes gains disponibles pour un versement' })
  async funds(@CurrentUser() user: AuthUser) {
    await this.needProfile(user.id);
    return this.payouts.funds({ type: 'driver', userId: user.id });
  }

  @Get('payouts')
  @ApiOperation({ summary: 'Mes versements' })
  async list(@CurrentUser() user: AuthUser, @Query() q: PayoutListQuery) {
    await this.needProfile(user.id);
    return this.payouts.listFor({ type: 'driver', userId: user.id }, q.limit);
  }

  @Post('payouts')
  @ApiOperation({ summary: 'Demander le versement de mes gains sur mon Mobile Money' })
  async request(@CurrentUser() user: AuthUser, @Body() dto: PayoutRequestDto, @ClientIp() ip: string | null) {
    await this.needProfile(user.id);
    return this.payouts.request({ type: 'driver', userId: user.id }, user, dto, ip);
  }

  @Post('payouts/:payoutId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retirer ma demande pas encore traitée' })
  cancel(@Param('payoutId', ParseUUIDPipe) payoutId: string, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.payouts.cancel({ type: 'driver', userId: user.id }, payoutId, user, ip);
  }
}

@ApiTags('Portefeuille')
@ApiBearerAuth()
@Controller('wallet/withdrawals')
export class ClientWithdrawalsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('funds')
  @ApiOperation({ summary: 'Argent remboursé que je peux retirer vers mon Mobile Money' })
  funds(@CurrentUser() user: AuthUser) {
    return this.payouts.funds({ type: 'client', userId: user.id });
  }

  @Get()
  @ApiOperation({ summary: 'Mes retraits' })
  list(@CurrentUser() user: AuthUser, @Query() q: PayoutListQuery) {
    return this.payouts.listFor({ type: 'client', userId: user.id }, q.limit);
  }

  @Post()
  @ApiOperation({ summary: 'Retirer un remboursement vers le numéro de mon compte (envoi immédiat par FedaPay si possible)' })
  request(@CurrentUser() user: AuthUser, @Body() dto: ClientWithdrawalDto, @ClientIp() ip: string | null) {
    return this.payouts.clientWithdraw(user, dto.amount, dto.method, ip);
  }

  @Post(':payoutId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Annuler un retrait qui attend encore l’équipe' })
  cancel(@CurrentUser() user: AuthUser, @Param('payoutId', ParseUUIDPipe) id: string, @ClientIp() ip: string | null) {
    return this.payouts.cancel({ type: 'client', userId: user.id }, id, user, ip);
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payouts')
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Versements : d’abord ceux à traiter' })
  list(@Query() q: PayoutListQuery) {
    return this.payouts.adminList(q);
  }

  @Post('payouts/:id/approve')
  @HttpCode(200)
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Valider et envoyer par FedaPay (versements activés sur le compte FedaPay)' })
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.payouts.approve(id, user, ip);
  }

  @Post('payouts/:id/reject')
  @HttpCode(200)
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Refuser : l’argent revient au solde du bénéficiaire' })
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PayoutReasonDto, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.payouts.reject(id, user, dto.reason, ip);
  }

  @Post('payouts/:id/paid-manually')
  @HttpCode(200)
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Marquer comme payé hors de FedaPay, avec la référence du paiement' })
  manual(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualPayoutDto, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.payouts.markPaidManually(id, user, dto.reference, ip);
  }

  @Post('payouts/:id/sync')
  @HttpCode(200)
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Relire l’état chez FedaPay' })
  sync(@Param('id', ParseUUIDPipe) id: string) {
    return this.payouts.adminSync(id);
  }

  @Get('settings/payouts')
  @RequirePermission('payouts.manage')
  @ApiOperation({ summary: 'Règles des versements' })
  settings() {
    return this.payouts.policy();
  }

  @Put('settings/payouts')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Modifier le minimum de versement' })
  setSettings(@Body() dto: PayoutSettingsDto, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.payouts.setPolicy(dto, user, ip);
  }
}

@Module({
  imports: [WalletModule, DeliveryModule, ShopsModule],
  controllers: [ShopPayoutsController, DriverPayoutsController, ClientWithdrawalsController, AdminPayoutsController],
  providers: [PayoutsService],
  exports: [PayoutsService],
})
export class PayoutsModule {}
