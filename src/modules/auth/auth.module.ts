import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SmsService } from './sms';
import { LegalModule } from '../legal/legal.module';

@Global()
@Module({
  imports: [LegalModule],
  controllers: [AuthController],
  providers: [AuthService, SmsService],
  exports: [AuthService, SmsService],
})
export class AuthModule {}
