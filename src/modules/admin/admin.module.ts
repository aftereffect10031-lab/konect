import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminSettingsController, SmsSettingsService } from './settings.controller';

@Module({
  imports: [DeliveryModule, WalletModule],
  controllers: [AdminController, AdminSettingsController],
  providers: [AdminService, SmsSettingsService],
})
export class AdminModule {}
