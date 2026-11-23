import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ClientIp, Public, UserAgent } from '../../common/auth/decorators';
import { AuthService } from './auth.service';
import { RefreshDto, RequestOtpDto, VerifyOtpDto } from './auth.dto';

@ApiTags('Connexion')
@Public()
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('otp/request')
  @HttpCode(202)
  @ApiOperation({ summary: 'Envoyer un code de connexion par e-mail (adresse demandée à la première connexion)' })
  request(@Body() dto: RequestOtpDto, @ClientIp() ip: string | null) {
    return this.auth.requestOtp(dto.phone, dto.email, ip);
  }

  @Post('otp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vérifier le code et ouvrir une session ; crée le compte au premier passage' })
  verify(@Body() dto: VerifyOtpDto, @UserAgent() ua: string | null) {
    return this.auth.verifyOtp(dto.phone, dto.code, ua, dto.acceptTerms === true);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Renouveler la session ; chaque jeton de renouvellement ne sert qu’une fois' })
  refresh(@Body() dto: RefreshDto, @UserAgent() ua: string | null) {
    return this.auth.refresh(dto.refreshToken, ua);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Fermer la session' })
  async logout(@Body() dto: RefreshDto) {
    await this.auth.logout(dto.refreshToken);
  }
}
