import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, ClientIp, CurrentUser, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { ReasonDto } from '../admin/admin.dto';
import { TrustModule } from '../trust/trust.module';
import { AdminOrdersQuery, DriversQuery, MfaCodeDto, ProductsQuery, ReportQuery, SecurityPolicyDto } from './console.dto';
import { ConsoleService } from './console.service';

/** Double vérification : hors du préfixe /admin, pour pouvoir la faire avant d'y accéder. */
@ApiTags('Sécurité de l’équipe')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('me/mfa')
export class MfaController {
  constructor(private readonly console: ConsoleService) {}

  @Get()
  @ApiOperation({ summary: 'État de ma double vérification et de cette session' })
  status(@CurrentUser() u: AuthUser) {
    return this.console.mfaStatus(u);
  }

  @Post('setup')
  @HttpCode(200)
  @ApiOperation({ summary: 'Créer le secret à scanner dans l’application d’authentification' })
  setup(@CurrentUser() u: AuthUser) {
    return this.console.mfaSetup(u);
  }

  @Post('enable')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Activer avec un premier code ; la session en cours est vérifiée' })
  enable(@CurrentUser() u: AuthUser, @Body() dto: MfaCodeDto, @ClientIp() ip: string | null) {
    return this.console.mfaEnable(u, dto.code, ip);
  }

  @Post('verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Vérifier cette session (valable 12 heures)' })
  verify(@CurrentUser() u: AuthUser, @Body() dto: MfaCodeDto, @ClientIp() ip: string | null) {
    return this.console.mfaVerify(u, dto.code, ip);
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class ConsoleController {
  constructor(private readonly console: ConsoleService) {}

  @Get('reports/summary')
  @RequirePermission('commissions.read')
  @ApiOperation({ summary: 'Tableau de bord : ventes, commissions perçues, remboursements, versements, choses à traiter' })
  summary(@Query() q: ReportQuery) {
    return this.console.summary(q);
  }

  @Get('reports/commissions')
  @RequirePermission('commissions.read')
  @ApiOperation({ summary: 'Commissions perçues par jour, par mois ou par boutique' })
  commissions(@Query() q: ReportQuery) {
    return this.console.commissions(q);
  }

  @Get('orders')
  @RequirePermission('orders.oversee')
  @ApiOperation({ summary: 'Rechercher des commandes (numéro, boutique, téléphone du client)' })
  orders(@Query() q: AdminOrdersQuery) {
    return this.console.orders(q);
  }

  @Get('orders/:id')
  @RequirePermission('orders.oversee')
  @ApiOperation({ summary: 'Dossier complet d’une commande : articles, course, factures, réclamation, écritures, journal' })
  order(@Param('id', ParseUUIDPipe) id: string) {
    return this.console.order(id);
  }

  @Get('drivers')
  @RequirePermission('accounts.read')
  @ApiOperation({ summary: 'Livreurs : d’abord ceux à vérifier' })
  drivers(@Query() q: DriversQuery) {
    return this.console.drivers(q);
  }

  @Get('drivers/:id')
  @RequirePermission('accounts.read')
  @ApiOperation({ summary: 'Dossier d’un livreur : véhicule, pièces, zones, confiance, courses' })
  driver(@Param('id', ParseUUIDPipe) id: string) {
    return this.console.driver(id);
  }

  @Get('products')
  @RequirePermission('catalog.moderate')
  @ApiOperation({ summary: 'Rechercher des produits à modérer' })
  products(@Query() q: ProductsQuery) {
    return this.console.products(q);
  }

  @Get('team')
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Membres de l’équipe, rôles et double vérification' })
  team() {
    return this.console.team();
  }

  @Post('users/:id/mfa/reset')
  @HttpCode(200)
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Réinitialiser la double vérification d’un membre (téléphone perdu)' })
  reset(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.console.mfaReset(id, u, dto.reason, ip);
  }

  @Get('settings/security')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Règle de double vérification de l’équipe' })
  security() {
    return this.console.securityPolicy();
  }

  @Put('settings/security')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Rendre la double vérification obligatoire (ou non) pour toute l’équipe' })
  setSecurity(@Body() dto: SecurityPolicyDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string | null) {
    return this.console.setSecurityPolicy(dto.required, u, dto.reason, ip);
  }
}

@Module({ imports: [TrustModule], controllers: [MfaController, ConsoleController], providers: [ConsoleService] })
export class ConsoleModule {}
