import { Module } from '@nestjs/common';
import { LegalModule } from '../legal/legal.module';
import { WalletModule } from '../wallet/wallet.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

@Module({ imports: [LegalModule, WalletModule], controllers: [AccountController], providers: [AccountService] })
export class AccountModule {}
