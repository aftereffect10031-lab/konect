import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowSuspended, AuthUser, ClientIp, CurrentUser } from '../../common/auth/decorators';
import { AccountService } from './account.service';
import { CreateAddressDto, DeleteAccountDto, PageQuery, UpdateAddressDto, UpdateMeDto } from './account.dto';

@ApiTags('Mon compte')
@ApiBearerAuth()
@Controller('me')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get()
  @AllowSuspended()
  @ApiOperation({ summary: 'Mon compte, mes rôles, mes boutiques ; accessible même suspendu pour afficher le motif' })
  me(@CurrentUser() user: AuthUser) {
    return this.account.me(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Modifier mon nom ou mon profil (client, vendeur, livreur)' })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto) {
    return this.account.updateMe(user.id, dto);
  }

  @Post('terms')
  @HttpCode(200)
  @AllowSuspended()
  @ApiOperation({ summary: 'Accepter les conditions d’utilisation et la politique de confidentialité en vigueur' })
  acceptTerms(@CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.account.acceptTerms(user.id, ip);
  }

  @Post('delete')
  @HttpCode(200)
  @AllowSuspended()
  @ApiOperation({ summary: 'Supprimer mon compte : définitif, refusé tant qu’il reste de l’argent ou une opération en cours' })
  deleteMe(@CurrentUser() user: AuthUser, @Body() _dto: DeleteAccountDto, @ClientIp() ip: string | null) {
    return this.account.deleteMe(user.id, ip);
  }

  @Get('addresses')
  @ApiOperation({ summary: 'Mes adresses de livraison' })
  addresses(@CurrentUser() user: AuthUser) {
    return this.account.listAddresses(user.id);
  }

  @Post('addresses')
  @ApiOperation({ summary: 'Ajouter une adresse ; la première devient l’adresse par défaut' })
  createAddress(@CurrentUser() user: AuthUser, @Body() dto: CreateAddressDto) {
    return this.account.createAddress(user.id, dto);
  }

  @Patch('addresses/:id')
  @ApiOperation({ summary: 'Modifier une adresse' })
  updateAddress(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAddressDto) {
    return this.account.updateAddress(user.id, id, dto);
  }

  @Delete('addresses/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Supprimer une adresse' })
  async deleteAddress(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.account.deleteAddress(user.id, id);
  }

  @Get('notifications')
  @AllowSuspended()
  @ApiOperation({ summary: 'Mes notifications, les plus récentes d’abord' })
  notifications(@CurrentUser() user: AuthUser, @Query() q: PageQuery) {
    return this.account.notifications(user.id, q.cursor, q.limit);
  }

  @Post('notifications/:id/read')
  @HttpCode(204)
  @AllowSuspended()
  @ApiOperation({ summary: 'Marquer une notification comme lue' })
  async read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.account.markRead(user.id, id);
  }
}
