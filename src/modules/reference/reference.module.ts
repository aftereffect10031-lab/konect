import { Controller, Get, Inject, Module } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { asc, eq } from 'drizzle-orm';
import { Public } from '../../common/auth/decorators';
import { DB, Db } from '../../db/db.module';
import { categories, zones } from '../../db/schema';

@ApiTags('Référentiel')
@Public()
@Controller()
export class ReferenceController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('zones')
  @ApiOperation({ summary: 'Zones desservies' })
  zones() {
    return this.db
      .select({ code: zones.code, name: zones.name, city: zones.city })
      .from(zones)
      .where(eq(zones.active, true))
      .orderBy(asc(zones.position), asc(zones.name));
  }

  @Get('categories')
  @ApiOperation({ summary: 'Catégories de produits' })
  categories() {
    return this.db
      .select({ code: categories.code, name: categories.name })
      .from(categories)
      .where(eq(categories.active, true))
      .orderBy(asc(categories.position), asc(categories.name));
  }
}

@Module({ controllers: [ReferenceController] })
export class ReferenceModule {}
