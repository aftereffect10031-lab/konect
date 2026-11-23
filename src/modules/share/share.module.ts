import { Body, Controller, Get, Inject, Injectable, Module, Param, ParseUUIDPipe, Put, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl, Length, ValidateIf } from 'class-validator';
import { asc, eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { ENV, Env } from '../../config/env';
import { DB, Db } from '../../db/db.module';
import { productImages } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { AuthUser, ClientIp, CurrentUser, Public, RequirePermission, Roles } from '../../common/auth/decorators';
import { STAFF_ROLES } from '../../common/auth/permissions';
import { requireReason } from '../../common/errors';
import { SettingsService } from '../../common/settings.service';
import { CatalogService } from '../shops/catalog.service';
import { ShopsModule } from '../shops/shops.module';

export class AppLinksDto {
  /** Lien Google Play, quand l'application y sera publiée */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ require_protocol: true, protocols: ['https'] }) androidUrl?: string | null;
  /** Lien App Store, quand l'application y sera publiée */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUrl({ require_protocol: true, protocols: ['https'] }) iosUrl?: string | null;
  @IsString() @Length(4, 300) reason: string;
}

interface AppLinks {
  androidUrl: string | null;
  iosUrl: string | null;
}
const APP_LINKS_KEY = 'app.links';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fcfa = (n: number) => `${new Intl.NumberFormat('fr-FR').format(n).replace(/ | /g, ' ')} FCFA`;

@Injectable()
export class ShareService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly catalog: CatalogService,
    private readonly settings: SettingsService,
  ) {}

  baseUrl(req: Request): string {
    return (this.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  }

  async links(): Promise<AppLinks> {
    return { androidUrl: null, iosUrl: null, ...((await this.settings.get<AppLinks>(APP_LINKS_KEY)) ?? {}) };
  }

  async setLinks(dto: AppLinksDto, actorId: string) {
    const current = await this.links();
    const next = { androidUrl: dto.androidUrl === undefined ? current.androidUrl : dto.androidUrl, iosUrl: dto.iosUrl === undefined ? current.iosUrl : dto.iosUrl };
    await this.settings.set(APP_LINKS_KEY, next, actorId);
    return next;
  }

  /** Lien à partager et texte prêt à coller sur WhatsApp, Facebook ou TikTok. */
  async productShare(req: Request, productId: string) {
    const p = await this.catalog.product(productId);
    const url = `${this.baseUrl(req)}/p/${p.id}`;
    const promo = p.promotion ? ` (${p.promotion.label}, jusqu’au ${p.promotion.endsAt.toLocaleDateString('fr-FR')})` : '';
    return { url, title: p.name, text: `${p.name} à ${fcfa(p.price)}${promo} chez ${p.shop.name} sur KÓNÉCT : ${url}` };
  }

  async shopShare(req: Request, slug: string) {
    const { shop } = await this.catalog.shop(slug, {});
    const url = `${this.baseUrl(req)}/s/${shop.slug}`;
    return { url, title: shop.name, text: `Découvrez ${shop.name} sur KÓNÉCT : ${url}` };
  }

  private page(o: { title: string; description: string; image: string | null; url: string; openUrl: string; heading: string; sub: string; price?: string; was?: string; links: AppLinks }) {
    const store = [
      o.links.androidUrl ? `<a class="btn ghost" href="${esc(o.links.androidUrl)}">Google Play</a>` : '',
      o.links.iosUrl ? `<a class="btn ghost" href="${esc(o.links.iosUrl)}">App Store</a>` : '',
    ].join('');
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description)}">
<meta property="og:type" content="product"><meta property="og:site_name" content="KÓNÉCT">
<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}">
<meta property="og:url" content="${esc(o.url)}">${o.image ? `<meta property="og:image" content="${esc(o.image)}"><meta name="twitter:image" content="${esc(o.image)}">` : ''}
<meta name="twitter:card" content="${o.image ? 'summary_large_image' : 'summary'}"><meta name="theme-color" content="#6B1A2C">
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F6F1EF;color:#24161A;display:grid;min-height:100vh;place-items:center;padding:20px}
.card{width:100%;max-width:420px;background:#fff;border-radius:24px;overflow:hidden;box-shadow:0 12px 40px rgba(60,20,30,.12)}
.img{aspect-ratio:1/1;background:#EFE4E1 center/cover no-repeat}.body{padding:22px}
.brand{font-weight:800;letter-spacing:.02em;color:#6B1A2C;font-size:14px}h1{font-size:22px;margin:6px 0 4px;line-height:1.25}
.sub{color:#6E5A5F;font-size:14px}.price{font-size:24px;font-weight:800;color:#6B1A2C;margin:14px 0 0}.was{color:#8C7A7E;text-decoration:line-through;font-size:15px;margin-left:8px;font-weight:500}
.btn{display:block;text-align:center;padding:14px 16px;border-radius:14px;background:#6B1A2C;color:#fff;font-weight:700;text-decoration:none;margin-top:12px}
.btn.ghost{background:#fff;color:#6B1A2C;border:1.5px solid #E3D3D6}.note{font-size:13px;color:#6E5A5F;margin-top:14px;line-height:1.45}
</style></head><body><main class="card">
${o.image ? `<div class="img" style="background-image:url('${esc(o.image)}')" role="img" aria-label="${esc(o.heading)}"></div>` : ''}
<div class="body"><div class="brand">KÓNÉCT</div><h1>${esc(o.heading)}</h1><div class="sub">${esc(o.sub)}</div>
${o.price ? `<p class="price">${esc(o.price)}${o.was ? `<span class="was">${esc(o.was)}</span>` : ''}</p>` : ''}
<a class="btn" href="${esc(o.openUrl)}">Voir dans l’application</a>${store}
<p class="note">Pas encore l’application ? Ouvrez-la ci-dessus puis choisissez « Ajouter à l’écran d’accueil » pour l’installer en un geste.</p>
</div></main></body></html>`;
  }

  async productPage(req: Request, productId: string): Promise<string | null> {
    let p;
    try {
      p = await this.catalog.product(productId);
    } catch {
      return null;
    }
    const base = this.baseUrl(req);
    const [img] = await this.db.select({ fileId: productImages.fileId }).from(productImages).where(eq(productImages.productId, productId)).orderBy(asc(productImages.position)).limit(1);
    const until = p.promotion ? ` · ${p.promotion.label} jusqu’au ${p.promotion.endsAt.toLocaleDateString('fr-FR')}` : '';
    return this.page({
      title: `${p.name} — ${fcfa(p.price)}`,
      description: `Chez ${p.shop.name}${p.shop.zoneName ? `, ${p.shop.zoneName}` : ''}${until}. Livraison ou retrait sur KÓNÉCT.`,
      image: img ? `${base}/v1/files/${img.fileId}` : null,
      url: `${base}/p/${p.id}`,
      openUrl: `${base}/app/#/produit/${p.id}`,
      heading: p.name,
      sub: `${p.shop.name}${p.shop.verified ? ' · boutique vérifiée' : ''}`,
      price: fcfa(p.price),
      was: p.compareAtPrice && p.compareAtPrice > p.price ? fcfa(p.compareAtPrice) : undefined,
      links: await this.links(),
    });
  }

  async shopPage(req: Request, slug: string): Promise<string | null> {
    let data;
    try {
      data = await this.catalog.shop(slug, {});
    } catch {
      return null;
    }
    const base = this.baseUrl(req);
    const s = data.shop;
    return this.page({
      title: `${s.name} sur KÓNÉCT`,
      description: `${s.activity}${s.zoneName ? ` à ${s.zoneName}` : ''}. ${s.description}`.slice(0, 200),
      image: data.products.items[0]?.imageUrl ? `${base}${data.products.items[0].imageUrl}` : null,
      url: `${base}/s/${s.slug}`,
      openUrl: `${base}/app/#/boutique/${s.slug}`,
      heading: s.name,
      sub: `${s.activity}${s.zoneName ? ` · ${s.zoneName}` : ''}`,
      links: await this.links(),
    });
  }

  notFound(req: Request) {
    const base = this.baseUrl(req);
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KÓNÉCT</title></head>
<body style="font-family:system-ui;padding:40px;text-align:center;color:#24161A"><h1 style="color:#6B1A2C">Plus disponible</h1><p>Ce produit ou cette boutique n’est plus en vente.</p><p><a href="${esc(base)}/app/">Découvrir KÓNÉCT</a></p></body></html>`;
  }
}

/** Pages publiques des liens partagés : aperçu soigné sur les réseaux sociaux, puis ouverture de l'application. */
@ApiExcludeController()
@Public()
@Controller()
export class SharePagesController {
  constructor(private readonly share: ShareService) {}

  @Get('p/:id')
  async product(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const html = /^[0-9a-f-]{36}$/i.test(id) ? await this.share.productPage(req, id) : null;
    res.status(html ? 200 : 404).type('html').setHeader('Cache-Control', 'public, max-age=300');
    res.send(html ?? this.share.notFound(req));
  }

  @Get('s/:slug')
  async shop(@Param('slug') slug: string, @Req() req: Request, @Res() res: Response) {
    const html = await this.share.shopPage(req, slug);
    res.status(html ? 200 : 404).type('html').setHeader('Cache-Control', 'public, max-age=300');
    res.send(html ?? this.share.notFound(req));
  }
}

@ApiTags('Marketplace')
@Public()
@Controller('catalog')
export class ShareApiController {
  constructor(private readonly share: ShareService) {}

  @Get('products/:id/share')
  @ApiOperation({ summary: 'Lien de partage d’un produit et texte prêt à publier' })
  product(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.share.productShare(req, id);
  }

  @Get('shops/:slug/share')
  @ApiOperation({ summary: 'Lien de partage d’une boutique' })
  shop(@Param('slug') slug: string, @Req() req: Request) {
    return this.share.shopShare(req, slug);
  }

  @Get('app-links')
  @ApiOperation({ summary: 'Liens des stores, quand l’application y est publiée' })
  links() {
    return this.share.links();
  }
}

@ApiTags('Administration : réglages')
@ApiBearerAuth()
@Roles(...STAFF_ROLES)
@Controller('admin/settings')
export class AppLinksController {
  constructor(
    private readonly share: ShareService,
    private readonly audit: AuditService,
  ) {}

  @Put('app-links')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Liens Google Play et App Store affichés sur les pages de partage' })
  async set(@Body() dto: AppLinksDto, @CurrentUser() actor: AuthUser, @ClientIp() ip: string | null) {
    const reason = requireReason(dto.reason);
    const out = await this.share.setLinks(dto, actor.id);
    await this.audit.log({ actorId: actor.id, action: 'settings.app_links_updated', targetType: 'settings', targetId: APP_LINKS_KEY, reason, ip, metadata: { ...out } });
    return out;
  }
}

@Module({ imports: [ShopsModule], controllers: [SharePagesController, ShareApiController, AppLinksController], providers: [ShareService] })
export class ShareModule {}
