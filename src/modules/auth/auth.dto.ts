import { IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

export class RequestOtpDto {
  /** Numéro béninois, par exemple 01 97 12 34 56 */
  @IsString()
  @Length(8, 25)
  phone: string;

  /** Adresse e-mail où recevoir le code : obligatoire à la première connexion, ignorée ensuite (le code part à l'adresse du compte). */
  @IsOptional()
  @IsString()
  @Length(3, 254)
  email?: string;
}

export class VerifyOtpDto {
  @IsString()
  @Length(8, 25)
  phone: string;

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
