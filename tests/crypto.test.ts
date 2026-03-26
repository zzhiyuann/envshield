import { generateKey, encrypt, decrypt, isEncrypted } from '../src/crypto.js';

describe('generateKey', () => {
  it('returns a 32-byte Buffer', () => {
    const key = generateKey();
    expect(Buffer.isBuffer(key)).toBe(true);
    expect(key.length).toBe(32);
  });
});

describe('encrypt', () => {
  const key = generateKey();

  it('produces a valid token format starting with envshield:v1:', () => {
    const token = encrypt('hello', key);
    expect(token.startsWith('envshield:v1:')).toBe(true);
    // Format: envshield:v1:<24-char-iv-hex>:<base64-payload>
    const parts = token.split(':');
    expect(parts.length).toBe(4);
    expect(parts[0]).toBe('envshield');
    expect(parts[1]).toBe('v1');
    expect(parts[2]).toHaveLength(24); // 12 bytes = 24 hex chars
  });

  it('produces different tokens for the same input (unique IV)', () => {
    const token1 = encrypt('same-value', key);
    const token2 = encrypt('same-value', key);
    expect(token1).not.toBe(token2);
  });
});

describe('encrypt -> decrypt roundtrip', () => {
  const key = generateKey();

  it('returns the original value', () => {
    const plaintext = 'my-secret-value-123';
    const token = encrypt(plaintext, key);
    const result = decrypt(token, key);
    expect(result).toBe(plaintext);
  });

  it('handles empty string', () => {
    const token = encrypt('', key);
    const result = decrypt(token, key);
    expect(result).toBe('');
  });

  it('handles unicode and emoji', () => {
    const plaintext = 'hello \u{1F512} world \u00E9\u00E8\u00EA \u4F60\u597D';
    const token = encrypt(plaintext, key);
    const result = decrypt(token, key);
    expect(result).toBe(plaintext);
  });

  it('handles very long values (10KB+)', () => {
    const plaintext = 'a'.repeat(10 * 1024);
    const token = encrypt(plaintext, key);
    const result = decrypt(token, key);
    expect(result).toBe(plaintext);
  });
});

describe('decrypt', () => {
  it('throws with wrong key', () => {
    const key1 = generateKey();
    const key2 = generateKey();
    const token = encrypt('secret', key1);
    expect(() => decrypt(token, key2)).toThrow();
  });

  it('throws with malformed token (missing prefix)', () => {
    expect(() => decrypt('not-a-token', generateKey())).toThrow();
  });

  it('throws with malformed token (truncated)', () => {
    expect(() => decrypt('envshield:v1:', generateKey())).toThrow();
  });

  it('throws with malformed token (bad iv length)', () => {
    expect(() => decrypt('envshield:v1:short:AAAA', generateKey())).toThrow();
  });
});

describe('isEncrypted', () => {
  it('returns true for encrypted values', () => {
    const key = generateKey();
    const token = encrypt('test', key);
    expect(isEncrypted(token)).toBe(true);
  });

  it('returns true for any string with the envshield prefix', () => {
    expect(isEncrypted('envshield:v1:anything')).toBe(true);
  });

  it('returns false for plain values', () => {
    expect(isEncrypted('my-secret')).toBe(false);
    expect(isEncrypted('')).toBe(false);
    expect(isEncrypted('ENVSHIELD:v1:wrong-case')).toBe(false);
    expect(isEncrypted('sk-1234567890')).toBe(false);
  });
});
