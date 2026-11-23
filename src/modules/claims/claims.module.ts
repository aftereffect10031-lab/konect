import { InvoicesModule } from '../invoices/invoices.module';
import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, ClientIp, CurrentUser, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { DeliveryModule } from '../delivery/delivery.module';
import { ShopAccessService } from '../shops/shop-access.service';
import { ShopsModule } from '../shops/shops.module';
import { UPLOAD_HARD_LIMIT } from '../shops/shops.controller';
import { TrustModule } from '../trust/trust.module';
import { WalletModule } from '../wallet/wallet.module';
import { ClaimDecisionDto, ClaimListQuery, ClaimReplyDto, CreateClaimDto } from './claims.dto';
import { ClaimsService } from './claims.service';

@ApiTags('Réclamations')
@ApiBearerAuth()
@Controller('orders/:orderId')
export class ClientClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @Get('after-sale')
  @ApiOperation({ summary: 'Après-vente d’une commande : réclamation possible ou en cours, avis à donner' })
  afterSale(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthUser) {
    return this.claims.afterSale(user, orderId);
  }

  @Post('claim')
  @ApiOperation({ summary: 'Signaler un problème sur une commande reçue, dans le délai de réclamation' })
  create(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthUser, @Body() dto: CreateClaimDto, @ClientIp() ip: string | null) {
    return this.claims.create(user, orderId, dto, ip);
  }

  @Post('claim/photo')
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', UPLOAD_HARD_LIMIT))
  @ApiOperation({ summary: 'Joindre une photo à la réclamation (JPEG, PNG, WebP)' })
  photo(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.claims.addPhoto(user, orderId, file);
  }

  @Post('claim/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: 'Retirer ma réclamation' })
  withdraw(@Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.claims.withdraw(user, orderId, ip);
  }
}

@ApiTags('Réclamations')
@ApiBearerAuth()
@Controller('shops/:shopId')
export class ShopClaimsController {
  constructor(
    private readonly claims: ClaimsService,
    private readonly access: ShopAccessService,
  ) {}

  @Get('claims')
  @ApiOperation({ summary: 'Réclamations des clients de la boutique : d’abord celles en cours' })
  async list(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() user: AuthUser, @Query() q: ClaimListQuery) {
    await this.access.require(shopId, user.id, 'orders.read');
    return this.claims.shopList(shopId, q);
  }

  @Get('orders/:orderId/claim')
  @ApiOperation({ summary: 'Réclamation sur une commande de la boutique, s’il y en a une' })
  async forOrder(@Param('shopId', ParseUUIDPipe) shopId: string, @Param('orderId', ParseUUIDPipe) orderId: string, @CurrentUser() user: AuthUser) {
    await this.access.require(shopId, user.id, 'orders.read');
    return this.claims.forShopOrder(shopId, orderId);
  }

  @Post('claims/:claimId/reply')
  @HttpCode(200)
  @ApiOperation({ summary: 'Répondre à une réclamation (propriétaire ou gérant)' })
  async reply(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('claimId', ParseUUIDPipe) claimId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: ClaimReplyDto,
    @ClientIp() ip: string | null,
  ) {
    await this.access.require(shopId, user.id, 'claims.reply');
    return this.claims.reply(shopId, claimId, user, dto.response, ip);
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminClaimsController {
  constructor(private readonly claims: ClaimsService) {}

  @Get('claims')
  @RequirePermission('claims.manage')
  @ApiOperation({ summary: 'Réclamations : d’abord celles à trancher' })
  list(@Query() q: ClaimListQuery) {
    return this.claims.adminList(q);
  }

  @Post('claims/:id/decision')
  @HttpCode(200)
  @RequirePermission('claims.manage')
  @ApiOperation({ summary: 'Trancher : rembourser le client (payé par la boutique ou par KÓNÉCT) ou refuser' })
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ClaimDecisionDto, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.claims.decide(id, user, dto, ip);
  }
}

@Module({ imports: [WalletModule, DeliveryModule, ShopsModule, TrustModule, InvoicesModule], controllers: [ClientClaimsController, ShopClaimsController, AdminClaimsController], providers: [ClaimsService] })
export class ClaimsModule {}
