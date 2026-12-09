import {
  base32Decode,
  base32Encode,
  hotp,
  otpauthUri,
  reusedTotp,
  totp,
  verifyTotp,
} from './totp';
import {
  challengeHash,
  decryptSecret,
  encryptSecret,
  looksLikeRecoveryCode,
  mfaKey,
  newRecoveryCodes,
  recoveryCodeHash,
} from './mfa-crypto';

const seed = (length: number) =>
  Buffer.from('1234567890'.repeat(7).slice(0, length), 'ascii');

describe('base32', () => {
  // RFC 4648 section 10.
  const vectors: [string, string][] = [
    ['', ''],
    ['f', 'MY======'],
    ['fo', 'MZXQ===='],
    ['foo', 'MZXW6==='],
    ['foob', 'MZXW6YQ='],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI======'],
  ];
  it.each(vectors)('encodes and decodes %p', (plain, encoded) => {
    expect(base32Encode(Buffer.from(plain))).toBe(encoded.replace(/=+$/, ''));
    expect(base32Decode(encoded).toString()).toBe(plain);
    expect(base32Decode(encoded.replace(/=+$/, '')).toString()).toBe(plain);
    expect(base32Decode(encoded.toLowerCase()).toString()).toBe(plain);
  });
  it('round-trips random secrets and ignores spaces', () => {
    for (let i = 0; i < 50; i++) {
      const data = Buffer.from(
        Array.from({ length: i }, () => Math.floor(Math.random() * 256)),
      );
      const encoded = base32Encode(data);
      expect(base32Decode(encoded)).toEqual(data);
      expect(base32Decode(encoded.replace(/(.{4})/g, '$1 '))).toEqual(data);
    }
  });
  it.each([
    ['MZXW1', 'character'],
    ['MZXW6YT!', 'character'],
    ['MZXW8YTB', 'character'],
    ['M', 'length'],
    ['MZX', 'length'],
    ['MZXW6Y', 'length'],
    ['MZ=XW6YTB', 'padding'],
    ['MZXQ==', 'padding'],
  ])('refuses %p (%s)', (input, problem) => {
    expect(() => base32Decode(input)).toThrow(`Invalid base32: ${problem}`);
  });
});

describe('HOTP and TOTP', () => {
  it('matches the RFC 4226 HOTP test values', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expected.forEach((code, counter) =>
      expect(hotp(seed(20), counter)).toBe(code),
    );
  });

  // RFC 6238 appendix B: 8 digits, three hash functions.
  it.each([
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ])(
    'matches the RFC 6238 test values at %p s',
    (time, sha1, sha256, sha512) => {
      expect(totp(seed(20), time * 1000, 8, 'sha1')).toBe(sha1);
      expect(totp(seed(32), time * 1000, 8, 'sha256')).toBe(sha256);
      expect(totp(seed(64), time * 1000, 8, 'sha512')).toBe(sha512);
    },
  );

  const secret = seed(20);
  const now = 1_111_111_111_000;
  const step = Math.floor(now / 30_000);

  it('accepts the codes one step either side of now, not two', () => {
    expect(verifyTotp(secret, totp(secret, now), now, null)).toBe(step);
    expect(verifyTotp(secret, totp(secret, now - 30_000), now, null)).toBe(
      step - 1,
    );
    expect(verifyTotp(secret, totp(secret, now + 30_000), now, null)).toBe(
      step + 1,
    );
    expect(
      verifyTotp(secret, totp(secret, now - 60_000), now, null),
    ).toBeNull();
    expect(
      verifyTotp(secret, totp(secret, now + 60_000), now, null),
    ).toBeNull();
  });

  it('never accepts a code from the last used step or before', () => {
    const code = totp(secret, now);
    expect(verifyTotp(secret, code, now, step)).toBeNull();
    expect(reusedTotp(secret, code, now, step)).toBe(true);
    expect(
      verifyTotp(secret, totp(secret, now - 30_000), now, step),
    ).toBeNull();
    expect(verifyTotp(secret, totp(secret, now + 30_000), now, step)).toBe(
      step + 1,
    );
    expect(reusedTotp(secret, '000000', now, step)).toBe(false);
  });

  it('refuses anything that is not six digits', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', ' 123456', '12 456'])
      expect(verifyTotp(secret, code, now, null)).toBeNull();
  });

  it('builds the authenticator link', () => {
    const uri = new URL(otpauthUri(secret, 'ada@example.com'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe(
      '/Kino Service Desk:ada@example.com',
    );
    expect(uri.searchParams.get('secret')).toBe(base32Encode(secret));
    expect(uri.searchParams.get('issuer')).toBe('Kino Service Desk');
    expect(uri.searchParams.get('period')).toBe('30');
  });
});

describe('MFA keys and secrets', () => {
  const env = {
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
    MFA_ENCRYPTION_KEY_ID: 'unit',
  };

  it('requires a 32-byte key and a plain key ID', () => {
    expect(() => mfaKey({})).toThrow('MFA_ENCRYPTION_KEY is required');
    expect(() =>
      mfaKey({ MFA_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow('32 bytes');
    expect(() => mfaKey({ ...env, MFA_ENCRYPTION_KEY_ID: 'a b' })).toThrow(
      'MFA_ENCRYPTION_KEY_ID',
    );
    expect(mfaKey(env).id).toBe('unit');
  });

  it('encrypts secrets bound to their user and key ID', () => {
    const key = mfaKey(env);
    const secret = Buffer.from('a secret of twenty b');
    const stored = encryptSecret(key, 7, secret);
    expect(stored.includes(secret)).toBe(false);
    expect(decryptSecret(key, 'unit', 7, stored)).toEqual(secret);
    expect(() => decryptSecret(key, 'unit', 8, stored)).toThrow();
    expect(() => decryptSecret(key, 'other', 7, stored)).toThrow(
      'MFA_ENCRYPTION_KEY_ID',
    );
    const otherKey = mfaKey({
      MFA_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
      MFA_ENCRYPTION_KEY_ID: 'unit',
    });
    expect(() => decryptSecret(otherKey, 'unit', 7, stored)).toThrow();
  });

  it('makes ten distinct recovery codes, hashed with the key', () => {
    const key = mfaKey(env);
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
      expect(looksLikeRecoveryCode(code)).toBe(true);
    }
    const hash = recoveryCodeHash(key, codes[0]);
    expect(
      recoveryCodeHash(key, codes[0].toLowerCase().replace('-', ' ')),
    ).toBe(hash);
    expect(hash).not.toBe(challengeHash(codes[0]));
    expect(looksLikeRecoveryCode('123456')).toBe(false);
  });
});
