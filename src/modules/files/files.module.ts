import { Controller, Get, Inject, Module, Param, ParseUUIDPipe, Req, Res } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { DB, Db } from '../../db/db.module';
import { claims, files, shopMembers, userRoles } from '../../db/schema';
import { Public } from '../../common/auth/decorators';
import { adminRolesFor } from '../../common/auth/permissions';
import { Errors } from '../../common/errors';
import { FilesService } from '../../common/files.service';

/**
 * Lecture des fichiers. Les photos de produits sont publiques ; les pièces de vérification
 * ne sont lisibles que par la personne qui les a déposées et par l'équipe de vérification ;
 * la photo d'une réclamation l'est aussi par l'équipe de la boutique concernée.
 */
@ApiTags('Fichiers')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly jwt: JwtService,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Lire un fichier ; jeton exigé pour les pièces privées' })
  async read(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const [meta] = await this.db.select().from(files).where(eq(files.id, id));
    if (!meta) throw Errors.notFound('Fichier');
    if (meta.visibility === 'private') {
      const userId = await this.userFromHeader(req);
      if (!userId) throw Errors.notFound('Fichier');
      if (userId !== meta.ownerUserId) {
        const roles = (await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userId))).map((r) => r.role);
        const staff = [...adminRolesFor('verifications.review'), ...adminRolesFor('claims.manage')];
        if (!staff.some((r) => roles.includes(r)) && !(await this.shopSeesClaimPhoto(id, userId))) throw Errors.notFound('Fichier');
      }
    }
    const { body } = await this.files.get(id);
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader('Content-Length', String(body.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(meta.originalName)}"`);
    res.setHeader('Cache-Control', meta.visibility === 'public' ? 'public, max-age=86400, immutable' : 'private, no-store');
    res.send(body);
  }

  private async shopSeesClaimPhoto(fileId: string, userId: string) {
    const rows = await this.db
      .select({ id: claims.id })
      .from(claims)
      .innerJoin(shopMembers, and(eq(shopMembers.shopId, claims.shopId), eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')))
      .where(eq(claims.photoFileId, fileId));
    return rows.length > 0;
  }

  private async userFromHeader(req: Request): Promise<string | null> {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) return null;
    try {
      const p = await this.jwt.verifyAsync<{ sub?: string; typ?: string }>(h.slice(7));
      return p.typ === 'access' && p.sub ? p.sub : null;
    } catch {
      return null;
    }
  }
}

@Module({ controllers: [FilesController] })
export class FilesModule {}
