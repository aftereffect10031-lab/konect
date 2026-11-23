import { base32Decode, base32Encode, totpAt, verifyTotp } from './totp';

describe('TOTP (RFC 6238)', () => {
  // Vecteurs de la RFC 6238 (SHA-1, secret ASCII « 12345678901234567890 »), ramenés à 6 chiffres.
  const secret = base32Encode(Buffer.from('12345678901234567890'));

  it('encode et décode le base32', () => {
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
  });

  it('retrouve les codes de la RFC', () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(secret, Math.floor(1234567890 / 30))).toBe('005924');
  });

  it('tolère un pas d’écart, mais pas deux, et refuse un code déjà utilisé', () => {
    const now = 1234567890_000;
    const step = Math.floor(1234567890 / 30);
    expect(verifyTotp(secret, totpAt(secret, step - 1), 0, now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step + 1), 0, now)).toBe(step + 1);
    expect(verifyTotp(secret, totpAt(secret, step - 2), 0, now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), step, now)).toBeNull();
    expect(verifyTotp(secret, '12345', 0, now)).toBeNull();
  });
});
