import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, ClientIp, CurrentUser, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { AdminService } from './admin.service';
import {
  AuditQuery,
  ChangeEmailDto,
  CreateCategoryDto,
  CreateCommissionRateDto,
  CreateZoneDto,
  DecisionDto,
  ReasonDto,
  RoleChangeDto,
  ShopListQuery,
  UpdateCategoryDto,
  UpdateZoneDto,
  UserListQuery,
  VerificationQuery,
} from './admin.dto';

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Compteurs de la console' })
  overview() {
    return this.admin.overview();
  }

  /* ---------- Vérifications ---------- */

  @Get('verifications')
  @RequirePermission('verifications.review')
  @ApiOperation({ summary: 'Pièces en attente de contrôle, les plus anciennes d’abord' })
  verifications(@Query() q: VerificationQuery) {
    return this.admin.pendingVerifications(q);
  }

  @Post('documents/:id/decision')
  @HttpCode(200)
  @RequirePermission('verifications.review')
  @ApiOperation({ summary: 'Accepter ou refuser une pièce ; le refus exige un motif' })
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecisionDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.decide(id, dto, actor, ip);
  }

  /* ---------- Comptes ---------- */

  @Get('users')
  @RequirePermission('accounts.read')
  @ApiOperation({ summary: 'Rechercher des comptes' })
  users(@Query() q: UserListQuery) {
    return this.admin.users(q);
  }

  @Get('users/:id')
  @RequirePermission('accounts.read')
  @ApiOperation({ summary: 'Fiche d’un compte' })
  user(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.user(id);
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  @RequirePermission('accounts.suspend')
  @ApiOperation({ summary: 'Suspendre un compte : sessions fermées immédiatement' })
  suspend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.suspendUser(id, dto.reason, actor, ip);
  }

  @Post('users/:id/reactivate')
  @HttpCode(200)
  @RequirePermission('accounts.suspend')
  @ApiOperation({ summary: 'Réactiver un compte' })
  reactivate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.reactivateUser(id, dto.reason, actor, ip);
  }

  @Post('users/:id/email')
  @HttpCode(200)
  @RequirePermission('accounts.suspend')
  @ApiOperation({ summary: 'Changer l’adresse e-mail où arrivent les codes de connexion d’un compte' })
  changeEmail(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeEmailDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.changeEmail(id, dto.email, dto.reason, actor, ip);
  }

  @Post('users/:id/roles')
  @HttpCode(200)
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Donner ou retirer un rôle d’équipe (admin, finance, support, moderation)' })
  roles(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleChangeDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.changeRole(id, dto, actor, ip);
  }

  /* ---------- Boutiques et catalogue ---------- */

  @Get('shops')
  @RequirePermission('accounts.read')
  @ApiOperation({ summary: 'Rechercher des boutiques' })
  shops(@Query() q: ShopListQuery) {
    return this.admin.shops(q);
  }

  @Post('shops/:id/suspend')
  @HttpCode(200)
  @RequirePermission('accounts.suspend')
  @ApiOperation({ summary: 'Suspendre une boutique : retirée de la marketplace' })
  suspendShop(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.setShopStatus(id, 'suspended', dto.reason, actor, ip);
  }

  @Post('shops/:id/reactivate')
  @HttpCode(200)
  @RequirePermission('accounts.suspend')
  @ApiOperation({ summary: 'Réactiver une boutique' })
  reactivateShop(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.setShopStatus(id, 'active', dto.reason, actor, ip);
  }

  @Post('products/:id/remove')
  @HttpCode(200)
  @RequirePermission('catalog.moderate')
  @ApiOperation({ summary: 'Retirer un produit du catalogue (modération)' })
  removeProduct(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.moderateProduct(id, 'remove', dto.reason, actor, ip);
  }

  @Post('products/:id/restore')
  @HttpCode(200)
  @RequirePermission('catalog.moderate')
  @ApiOperation({ summary: 'Rétablir un produit retiré, en brouillon' })
  restoreProduct(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.moderateProduct(id, 'restore', dto.reason, actor, ip);
  }

  /* ---------- Référentiel ---------- */

  @Get('zones')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Toutes les zones, actives ou non' })
  zones() {
    return this.admin.zones();
  }

  @Post('zones')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Ouvrir une zone' })
  createZone(@Body() dto: CreateZoneDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.createZone(dto, actor, ip);
  }

  @Patch('zones/:code')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Modifier ou fermer une zone' })
  updateZone(@Param('code') code: string, @Body() dto: UpdateZoneDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.updateZone(code, dto, actor, ip);
  }

  @Get('categories')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Toutes les catégories, actives ou non' })
  categories() {
    return this.admin.categories();
  }

  @Post('categories')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Créer une catégorie' })
  createCategory(@Body() dto: CreateCategoryDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.createCategory(dto, actor, ip);
  }

  @Patch('categories/:code')
  @RequirePermission('reference.manage')
  @ApiOperation({ summary: 'Modifier ou fermer une catégorie' })
  updateCategory(@Param('code') code: string, @Body() dto: UpdateCategoryDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.updateCategory(code, dto, actor, ip);
  }

  /* ---------- Commissions ---------- */

  @Get('commission-rates')
  @RequirePermission('commissions.read')
  @ApiOperation({ summary: 'Taux en vigueur et historique complet' })
  commissionRates() {
    return this.admin.commissionRates();
  }

  @Post('commission-rates')
  @RequirePermission('commissions.manage')
  @ApiOperation({ summary: 'Fixer un nouveau taux ; l’historique ne se modifie jamais' })
  addCommissionRate(@Body() dto: CreateCommissionRateDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    return this.admin.addCommissionRate(dto, actor, ip);
  }

  /* ---------- Audit ---------- */

  @Get('audit-logs')
  @RequirePermission('audit.read')
  @ApiOperation({ summary: 'Journal d’audit, le plus récent d’abord' })
  auditLogs(@Query() q: AuditQuery) {
    return this.admin.auditLogs(q);
  }
}
