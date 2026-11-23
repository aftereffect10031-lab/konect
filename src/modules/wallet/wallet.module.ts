import { requireAccountType } from '../../common/account-type';
import { Body, Controller, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, RawBodyRequest, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthUser, ClientIp, CurrentUser, Public } from '../../common/auth/decorators';
import { LedgerService } from './ledger.service';
import { CreateDepositDto, WalletHistoryQuery } from './wallet.dto';
import { WalletService } from './wallet.service';

@ApiTags('Portefeuille')
@ApiBearerAuth()
@Controller('wallet')
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  @ApiOperation({ summary: 'Mon solde, mes dépôts en attente et les montants que je peux déposer' })
  summary(@CurrentUser() user: AuthUser) {
    return this.wallet.summary(user.id);
  }

  @Get('history')
  @ApiOperation({ summary: 'Mouvements de mon portefeuille, les plus récents d’abord ; montant positif = entrée' })
  history(@CurrentUser() user: AuthUser, @Query() q: WalletHistoryQuery) {
    return this.wallet.history(user.id, q.cursor, q.limit);
  }

  @Post('deposits')
  @ApiOperation({ summary: 'Démarrer un dépôt : renvoie le lien de la page de paiement FedaPay à ouvrir' })
  deposit(@CurrentUser() user: AuthUser, @Body() dto: CreateDepositDto, @ClientIp() ip: string | null) {
    requireAccountType(user, 'client');
    return this.wallet.createDeposit(user, dto.amount, ip);
  }

  @Get('deposits/:id')
  @ApiOperation({ summary: 'État d’un dépôt ; interroge FedaPay s’il est encore en attente' })
  getDeposit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.wallet.getDeposit(user.id, id);
  }
}

/** Point de réception des notifications FedaPay. À déclarer dans le tableau de bord FedaPay, rubrique Webhooks. */
@ApiTags('Notifications des prestataires')
@Public()
@SkipThrottle()
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly wallet: WalletService) {}

  @Post('fedapay')
  @ApiExcludeEndpoint()
  async fedapay(@Req() req: RawBodyRequest<Request>, @Headers('x-fedapay-signature') signature: string | undefined, @Res() res: Response) {
    const raw = req.rawBody?.toString('utf8') ?? '';
    const { status, outcome } = await this.wallet.handleWebhook(raw, signature);
    res.status(status).json({ received: status === 200, outcome });
  }
}

@Module({ controllers: [WalletController, WebhooksController], providers: [WalletService, LedgerService], exports: [WalletService, LedgerService] })
export class WalletModule {}
