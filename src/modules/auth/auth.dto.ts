import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

export class RequestOtpDto {
  /** Adresse e-mail : le code de connexion y est envoyé ; le compte est créé au premier code validé */
  @IsString()
  @Length(3, 254)
  email: string;
}

export class VerifyOtpDto {
  @IsString()
  @Length(3, 254)
  email: string;

  /** Code reçu par e-mail, 6 chiffres */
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
