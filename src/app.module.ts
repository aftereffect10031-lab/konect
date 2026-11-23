import { DynamicModule, Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { ENV, Env } from './config/env';
import { DbModule } from './db/db.module';
import { AuthGuard } from './common/auth/auth.guard';
import { CommonModule } from './common/common.module';
import { AccountModule } from './modules/account/account.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { FilesModule } from './modules/files/files.module';
import { HealthModule } from './modules/health/health.module';
import { ReferenceModule } from './modules/reference/reference.module';
import { ShopsModule } from './modules/shops/shops.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { OrdersModule } from './modules/orders/orders.module';
import { ShareModule } from './modules/share/share.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { TrustModule } from './modules/trust/trust.module';
import { PushModule } from './modules/push/push.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { ConsoleModule } from './modules/console/console.module';
import { LegalModule } from './modules/legal/legal.module';

@Global()
@Module({})
class EnvModule {
  static register(env: Env): DynamicModule {
    return { module: EnvModule, providers: [{ provide: ENV, useValue: env }], exports: [ENV] };
  }
}

/** Module racine. La configuration est validée avant et injectée ici, ce qui permet aux tests de fournir la leur. */
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        EnvModule.register(env),
        LoggerModule.forRoot({
          pinoHttp: {
            level: env.LOG_LEVEL,
            transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
            // Jamais de jeton, de code ou de numéro complet dans les journaux.
            redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.body', 'res.headers["set-cookie"]'], remove: true },
            customProps: () => ({ service: 'konect-api' }),
            autoLogging: { ignore: (req) => req.url === '/v1/health' },
          },
        }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: env.THROTTLE_LIMIT_PER_MINUTE }]),
        JwtModule.register({ global: true, secret: env.JWT_SECRET, signOptions: { algorithm: 'HS256', issuer: 'konect-api' }, verifyOptions: { algorithms: ['HS256'], issuer: 'konect-api' } }),
        DbModule,
        CommonModule,
        AuthModule,
        AccountModule,
        ReferenceModule,
        ShopsModule,
        DriversModule,
        DeliveryModule,
        WalletModule,
        OrdersModule,
        ShareModule,
        PayoutsModule,
        ClaimsModule,
        TrustModule,
        PushModule,
        InvoicesModule,
        ConsoleModule,
        LegalModule,
        AdminModule,
        FilesModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    };
  }
}
