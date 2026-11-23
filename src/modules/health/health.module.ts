import { Controller, Get, Inject, Module, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Public } from '../../common/auth/decorators';
import { DB, Db } from '../../db/db.module';

const VERSION = process.env.npm_package_version ?? '0.5.0';

@ApiTags('Supervision')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  @ApiOperation({ summary: 'État du service et de la base ; 503 si la base ne répond pas' })
  async health(@Res({ passthrough: true }) res: Response) {
    const started = Date.now();
    try {
      await this.db.execute(sql`select 1`);
      return { status: 'ok', database: 'ok', databaseLatencyMs: Date.now() - started, version: VERSION, time: new Date() };
    } catch {
      res.status(503);
      return { status: 'degraded', database: 'unreachable', version: VERSION, time: new Date() };
    }
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
