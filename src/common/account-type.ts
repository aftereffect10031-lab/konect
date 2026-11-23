import type { AccountType } from '../db/schema';
import type { AuthUser } from './auth/decorators';
import { AppError } from './errors';

const NEEDED: Record<AccountType, string> = {
  client: 'Cette action est réservée aux comptes client.',
  seller: 'Les boutiques se créent avec un compte vendeur.',
  driver: 'Le profil livreur se crée avec un compte livreur.',
};

/** Commander, ouvrir une boutique ou devenir livreur demande d'avoir accepté les conditions d'utilisation. */
export function requireTerms(user: AuthUser) {
  if (!user.termsAccepted) throw new AppError(403, 'TERMS_REQUIRED', 'Acceptez d’abord les conditions d’utilisation et la politique de confidentialité.');
}

/** Refuse une action qui n'appartient pas au profil du compte (client, vendeur ou livreur). */
export function requireAccountType(user: AuthUser, type: AccountType) {
  if (user.accountType !== type) {
    throw new AppError(403, 'ACCOUNT_TYPE_MISMATCH', NEEDED[type], { accountType: user.accountType, required: type });
  }
}
