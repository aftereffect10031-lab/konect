import { Body, Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Public, UserAgent } from '../../common/auth/decorators';
import { PushEndpointDto, PushSubscriptionDto } from './push.dto';
import { PushService } from './push.service';

@ApiTags('Notifications sur le téléphone')
@Controller()
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('push/key')
  @Public()
  @ApiOperation({ summary: 'Clé publique VAPID, à passer à pushManager.subscribe()' })
  async key() {
    return { publicKey: (await this.push.vapid()).publicKey };
  }

  @Post('me/push-subscriptions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Recevoir les notifications sur ce téléphone' })
  subscribe(@CurrentUser() user: AuthUser, @Body() dto: PushSubscriptionDto, @UserAgent() ua: string | null) {
    return this.push.subscribe(user.id, dto, ua);
  }

  @Post('me/push-subscriptions/remove')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Ne plus recevoir les notifications sur ce téléphone' })
  unsubscribe(@CurrentUser() user: AuthUser, @Body() dto: PushEndpointDto) {
    return this.push.unsubscribe(user.id, dto.endpoint);
  }

  @Get('me/push-subscriptions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mes téléphones abonnés' })
  devices(@CurrentUser() user: AuthUser) {
    return this.push.devices(user.id);
  }

  @Post('me/push-subscriptions/test')
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Envoyer une notification d’essai à mes téléphones' })
  async test(@CurrentUser() user: AuthUser) {
    const sent = await this.push.sendToUser(user.id, { title: 'KÓNÉCT', body: 'Les notifications arrivent bien sur ce téléphone.', url: '#/compte', tag: 'test' });
    return { sent };
  }
}

@Module({ controllers: [PushController], providers: [PushService], exports: [PushService] })
export class PushModule {}
