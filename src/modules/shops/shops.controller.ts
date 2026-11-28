import { Errors } from '../../common/errors';
import { requireAccountType, requireTerms } from '../../common/account-type';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, ClientIp, CurrentUser, Public } from '../../common/auth/decorators';
import { DocumentsService } from '../documents/documents.service';
import { CatalogService } from './catalog.service';
import {
  CatalogQuery,
  CreateProductDto,
  CreateShopDto,
  InviteMemberDto,
  ProductListQuery,
  UpdateMemberDto,
  UpdateProductDto,
  UpdateShopDto,
  UploadShopDocumentDto,
} from './shops.dto';
import { ProductsService } from './products.service';
import { ShopAccessService } from './shop-access.service';
import { ShopsService } from './shops.service';

/** Limite technique de réception ; la limite métier (UPLOAD_MAX_BYTES) est contrôlée ensuite. */
export const UPLOAD_HARD_LIMIT = { limits: { fileSize: 20 * 1024 * 1024, files: 1 } };

const fileBody = (extra: Record<string, object> = {}) =>
  ApiBody({ schema: { type: 'object', required: ['file', ...Object.keys(extra)], properties: { file: { type: 'string', format: 'binary' }, ...extra } } });

@ApiTags('Boutiques')
@ApiBearerAuth()
@Controller('shops')
export class ShopsController {
  constructor(
    private readonly shops: ShopsService,
    private readonly products: ProductsService,
    private readonly documents: DocumentsService,
    private readonly access: ShopAccessService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Créer une boutique ; le créateur en devient propriétaire' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateShopDto, @ClientIp() ip: string | null) {
    requireAccountType(user, 'seller');
    requireTerms(user);
    if (!user.phone) throw Errors.badRequest('PHONE_REQUIRED', 'Ajoutez d’abord votre numéro de téléphone dans votre compte.');
    return this.shops.create(user.id, user.phone, dto, ip);
  }

  @Get('mine')
  @ApiOperation({ summary: 'Les boutiques dont je fais partie, avec mon rôle' })
  mine(@CurrentUser() user: AuthUser) {
    return this.shops.mine(user.id);
  }

  @Get(':shopId')
  @ApiOperation({ summary: 'Fiche de la boutique et état de sa vérification' })
  get(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    return this.shops.get(shopId, user.id);
  }

  @Patch(':shopId')
  @ApiOperation({ summary: 'Modifier la boutique (propriétaire, gérant)' })
  update(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: UpdateShopDto, @ClientIp() ip: string | null) {
    return this.shops.update(shopId, user.id, dto, ip);
  }

  /* ---------- Équipe ---------- */

  @Get(':shopId/members')
  @ApiOperation({ summary: 'Équipe de la boutique' })
  members(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    return this.shops.members(shopId, user.id);
  }

  @Post(':shopId/members')
  @ApiOperation({ summary: 'Ajouter un employé par son numéro (propriétaire)' })
  invite(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: InviteMemberDto, @ClientIp() ip: string | null) {
    return this.shops.invite(shopId, user.id, dto, ip);
  }

  @Patch(':shopId/members/:memberId')
  @ApiOperation({ summary: 'Changer le rôle d’un employé (propriétaire)' })
  updateMember(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() dto: UpdateMemberDto,
    @ClientIp() ip: string | null,
  ) {
    return this.shops.updateMember(shopId, user.id, memberId, dto, ip);
  }

  @Post(':shopId/members/:memberId/make-owner')
  @HttpCode(200)
  @ApiOperation({ summary: 'Transmettre la boutique à un membre actif ; vous devenez gérant (propriétaire)' })
  makeOwner(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('memberId', ParseUUIDPipe) memberId: string, @ClientIp() ip: string | null) {
    return this.shops.transferOwnership(shopId, user.id, memberId, ip);
  }

  @Delete(':shopId/members/:memberId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Retirer un employé (propriétaire)' })
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @ClientIp() ip: string | null,
  ) {
    await this.shops.removeMember(shopId, user.id, memberId, ip);
  }

  /* ---------- Vérification ---------- */

  @Get(':shopId/documents')
  @ApiOperation({ summary: 'Pièces de vérification et leur état (propriétaire)' })
  async listDocuments(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string) {
    await this.access.require(shopId, user.id, 'documents.manage');
    return this.documents.status('shop', shopId);
  }

  @Post(':shopId/documents')
  @ApiConsumes('multipart/form-data')
  @fileBody({ docType: { type: 'string', enum: ['manager_id', 'trade_register', 'address_proof'] } })
  @UseInterceptors(FileInterceptor('file', UPLOAD_HARD_LIMIT))
  @ApiOperation({ summary: 'Déposer une pièce : JPEG, PNG, WebP ou PDF (propriétaire)' })
  async uploadDocument(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Body() dto: UploadShopDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ClientIp() ip: string | null,
  ) {
    await this.access.require(shopId, user.id, 'documents.manage');
    return this.documents.submit('shop', shopId, dto.docType, file, user.id, ip);
  }

  /* ---------- Produits ---------- */

  @Get(':shopId/products')
  @ApiOperation({ summary: 'Produits de la boutique, tous statuts sauf archivés et retirés par défaut' })
  listProducts(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Query() q: ProductListQuery) {
    return this.products.list(shopId, user.id, q);
  }

  @Post(':shopId/products')
  @ApiOperation({ summary: 'Créer un produit (propriétaire, gérant, vente)' })
  createProduct(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Body() dto: CreateProductDto, @ClientIp() ip: string | null) {
    return this.products.create(shopId, user.id, dto, ip);
  }

  @Get(':shopId/products/:productId')
  @ApiOperation({ summary: 'Détail d’un produit avec stock par déclinaison' })
  getProduct(@CurrentUser() user: AuthUser, @Param('shopId', ParseUUIDPipe) shopId: string, @Param('productId', ParseUUIDPipe) productId: string) {
    return this.products.get(shopId, user.id, productId);
  }

  @Patch(':shopId/products/:productId')
  @ApiOperation({ summary: 'Modifier un produit, son statut ou ses déclinaisons' })
  updateProduct(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: UpdateProductDto,
    @ClientIp() ip: string | null,
  ) {
    return this.products.update(shopId, user.id, productId, dto, ip);
  }

  @Delete(':shopId/products/:productId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Archiver un produit' })
  async archiveProduct(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @ClientIp() ip: string | null,
  ) {
    await this.products.archive(shopId, user.id, productId, ip);
  }

  @Post(':shopId/products/:productId/images')
  @ApiConsumes('multipart/form-data')
  @fileBody()
  @UseInterceptors(FileInterceptor('file', UPLOAD_HARD_LIMIT))
  @ApiOperation({ summary: 'Ajouter une photo : JPEG, PNG ou WebP, 8 au plus' })
  addImage(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.products.addImage(shopId, user.id, productId, file);
  }

  @Delete(':shopId/products/:productId/images/:imageId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Retirer une photo' })
  async removeImage(
    @CurrentUser() user: AuthUser,
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    await this.products.removeImage(shopId, user.id, productId, imageId);
  }
}

@ApiTags('Marketplace')
@Public()
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('products')
  @ApiOperation({ summary: 'Produits visibles sur la marketplace, les plus récents d’abord' })
  products(@Query() q: CatalogQuery) {
    return this.catalog.list(q);
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Fiche produit publique' })
  product(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.product(id);
  }

  @Get('shops/:slug')
  @ApiOperation({ summary: 'Vitrine publique d’une boutique et ses produits' })
  shop(@Param('slug') slug: string, @Query() q: CatalogQuery) {
    return this.catalog.shop(slug, q);
  }
}
