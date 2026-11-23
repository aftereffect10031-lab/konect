import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminSettingsController, MailSettingsService } from './settings.controller';

@Module({
  imports: [DeliveryModule, WalletModule],
  controllers: [AdminController, AdminSettingsController],
  providers: [AdminService, MailSettingsService],
})
export class AdminModule {}
