import { Body, Controller, Get, HttpCode, Inject, Module, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { eq } from 'drizzle-orm';
import { AuthUser, ClientIp, CurrentUser, Public, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { Errors } from '../../common/errors';
import { DB, Db } from '../../db/db.module';
import { shops } from '../../db/schema';
import { HideReviewDto, ReviewDto, TrustListQuery } from './trust.dto';
import { TrustService } from './trust.service';

@ApiTags('Avis et confiance')
@ApiBearerAuth()
@Controller()
export class TrustController {
  constructor(
    private readonly trust: TrustService,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Post('orders/:id/review')
  @ApiOperation({ summary: 'Noter la boutique (et le livreur) après une commande reçue ; une fois par commande' })
  review(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Body() dto: ReviewDto) {
    return this.trust.review(user, id, dto);
  }

  @Get('catalog/shops/:slug/reviews')
  @Public()
  @ApiOperation({ summary: 'Derniers avis des clients sur une boutique' })
  async shopReviews(@Param('slug') slug: string) {
    const [s] = await this.db.select({ id: shops.id }).from(shops).where(eq(shops.slug, slug));
    if (!s) throw Errors.notFound('Boutique');
    return this.trust.shopReviews(s.id);
  }

  @Get('shops/:shopId/trust')
  @ApiOperation({ summary: 'Score de confiance de ma boutique et ce qui le compose' })
  async shopTrust(@Param('shopId', ParseUUIDPipe) shopId: string, @CurrentUser() user: AuthUser) {
    await this.trust.assertShopMember(shopId, user.id);
    return this.trust.shop(shopId);
  }

  @Get('driver/trust')
  @ApiOperation({ summary: 'Mon score de confiance de livreur' })
  driverTrust(@CurrentUser() user: AuthUser) {
    return this.trust.driver(user.id);
  }
}

@ApiTags('Administration')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin')
export class AdminTrustController {
  constructor(private readonly trust: TrustService) {}

  @Get('trust')
  @RequirePermission('trust.read')
  @ApiOperation({ summary: 'Boutiques ou livreurs, du score de confiance le plus bas au plus haut' })
  list(@Query() q: TrustListQuery) {
    return this.trust.adminList(q.type, q.limit);
  }

  @Get('reviews')
  @RequirePermission('reviews.moderate')
  @ApiOperation({ summary: 'Derniers avis laissés par les clients' })
  reviews() {
    return this.trust.adminReviews();
  }

  @Post('reviews/:id/hide')
  @HttpCode(200)
  @RequirePermission('reviews.moderate')
  @ApiOperation({ summary: 'Masquer un avis abusif (il ne compte plus dans le score)' })
  hide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: HideReviewDto, @CurrentUser() user: AuthUser, @ClientIp() ip: string | null) {
    return this.trust.hideReview(id, user, dto.reason, ip);
  }
}

@Module({ controllers: [TrustController, AdminTrustController], providers: [TrustService], exports: [TrustService] })
export class TrustModule {}
