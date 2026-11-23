import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

export class RequestOtpDto {
  /** Numéro béninois, par exemple 01 97 12 34 56 */
  @IsString()
  @Length(8, 25)
  phone: string;
}

export class VerifyOtpDto {
  @IsString()
  @Length(8, 25)
  phone: string;

  /** Code reçu par SMS, 6 chiffres */
  @Matches(/^\d{6}$/, { message: 'Le code compte 6 chiffres.' })
  code: string;

  /** Case « J'accepte les conditions d'utilisation et la politique de confidentialité » cochée */
  @IsOptional()
  @IsBoolean()
  acceptTerms?: boolean;
}

export class RefreshDto {
  @IsString()
  @Length(20, 200)
  refreshToken: string;
}
