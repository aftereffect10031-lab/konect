import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, ClientIp, CurrentUser, Public, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { ShopsModule } from '../shops/shops.module';
import { InvoiceListQuery, InvoicingSettingsDto } from './invoices.dto';
import { InvoicesService } from './invoices.service';

@ApiTags('Factures')
@ApiBearerAuth()
@Controller('shops/:shopId')
export class ShopInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('invoicing')
  @ApiOperation({ summary: 'Réglages de facturation : IFU, facture normalisée e-MECeF ou facture KÓNÉCT' })
  settings(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() u: AuthUser) {
    return this.invoices.getSettings(shopId, u.id);
  }

  @Put('invoicing')
  @ApiOperation({ summary: 'Enregistrer les réglages ; le jeton e-MECeF est vérifié auprès de la DGI avant activation' })
  save(@Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: InvoicingSettingsDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.invoices.saveSettings(shopId, u, dto, ip);
  }

  @Post('invoicing/disable-emecef')
  @HttpCode(200)
  @ApiOperation({ summary: 'Arrêter la facture normalisée et effacer le jeton' })
  disable(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.invoices.disableEmecef(shopId, u, ip);
  }

  @Get('invoicing/tax-rates')
  @ApiOperation({ summary: 'Taux des groupes de taxe, lus à la DGI avec le jeton de la boutique' })
  rates(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() u: AuthUser) {
    return this.invoices.taxRates(shopId, u.id);
  }

  @Get('invoices')
  @ApiOperation({ summary: 'Factures de la boutique ; d’abord celles en échec' })
  list(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() u: AuthUser, @Query() q: InvoiceListQuery) {
    return this.invoices.shopList(shopId, u.id, q);
  }

  @Post('invoices/:invoiceId/retry')
  @HttpCode(200)
  @ApiOperation({ summary: 'Relancer une facture non émise' })
  retry(@Param('shopId', ParseUUIDPipe) shopId: string, @Param('invoiceId', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.invoices.retry(shopId, u, id, ip);
  }
}

@ApiTags('Factures')
@ApiBearerAuth()
@Controller()
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get('orders/:orderId/invoices')
  @ApiOperation({ summary: 'Factures d’une de mes commandes' })
  forOrder(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() u: AuthUser) {
    return this.invoices.forOrder(u, orderId);
  }

  @Get('invoices/:id')
  @ApiOperation({ summary: 'Une facture (client, boutique ou équipe)' })
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.invoices.get(u, id);
  }

  @Public()
  @Get('invoices/shared/:token')
  @ApiOperation({ summary: 'Facture partagée par lien (sans connexion, sans le téléphone du client)' })
  shared(@Param('token') token: string) {
    return this.invoices.publicGet(token);
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin/invoices')
export class AdminInvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @RequirePermission('orders.oversee')
  @ApiOperation({ summary: 'Factures de la plateforme ; d’abord celles en échec ou à vérifier' })
  list(@Query() q: InvoiceListQuery) {
    return this.invoices.adminList(q);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @RequirePermission('orders.oversee')
  @ApiOperation({ summary: 'Relancer une facture en échec ou à vérifier' })
  retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.invoices.adminRetry(u, id, ip);
  }
}

@Module({ imports: [ShopsModule], controllers: [ShopInvoicesController, InvoicesController, AdminInvoicesController], providers: [InvoicesService], exports: [InvoicesService] })
export class InvoicesModule {}
