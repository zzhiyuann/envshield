import { isLikelySecret } from '../src/detector.js';

describe('isLikelySecret', () => {
  describe('detects secrets by key name', () => {
    it('detects keys with SECRET in name', () => {
      expect(isLikelySecret('APP_SECRET', 'abc123')).toBe(true);
      expect(isLikelySecret('MY_SECRET_KEY', 'value')).toBe(true);
    });

    it('detects keys with PASSWORD in name', () => {
      expect(isLikelySecret('DB_PASSWORD', 'hunter2')).toBe(true);
      expect(isLikelySecret('PASSWORD', 'pass123')).toBe(true);
    });

    it('detects keys with TOKEN in name', () => {
      expect(isLikelySecret('AUTH_TOKEN', 'tok_abc')).toBe(true);
      expect(isLikelySecret('REFRESH_TOKEN', 'rt_xyz')).toBe(true);
    });

    it('detects DATABASE_URL', () => {
      expect(isLikelySecret('DATABASE_URL', 'postgres://user:pass@host/db')).toBe(true);
    });

    it('detects AWS_SECRET_ACCESS_KEY', () => {
      expect(isLikelySecret('AWS_SECRET_ACCESS_KEY', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY')).toBe(true);
    });
  });

  describe('detects secrets by value pattern', () => {
    it('detects values starting with sk-', () => {
      expect(isLikelySecret('OPENAI_KEY', 'sk-abc123def456ghi789')).toBe(true);
    });

    it('detects values starting with ghp_', () => {
      expect(isLikelySecret('GH_TOKEN', 'ghp_ABCDEFghijklmnopqrstuvwxyz1234567890')).toBe(true);
    });

    it('detects values starting with AKIA', () => {
      expect(isLikelySecret('AWS_KEY', 'AKIAIOSFODNN7EXAMPLE')).toBe(true);
    });

    it('detects long random strings (high entropy)', () => {
      expect(isLikelySecret('SOME_KEY', 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v2w3x4')).toBe(true);
    });
  });

  describe('returns false for non-secrets', () => {
    it('returns false for empty values', () => {
      expect(isLikelySecret('SOME_KEY', '')).toBe(false);
    });

    it('returns false for common non-secrets', () => {
      expect(isLikelySecret('DEBUG', 'true')).toBe(false);
      expect(isLikelySecret('VERBOSE', 'false')).toBe(false);
      expect(isLikelySecret('HOST', 'localhost')).toBe(false);
      expect(isLikelySecret('PORT', '3000')).toBe(false);
      expect(isLikelySecret('PORT', '8080')).toBe(false);
    });

    it('returns false for already encrypted values (envshield:v1:...)', () => {
      expect(isLikelySecret('SECRET', 'envshield:v1:abc123def456ghi789jk:AAAA')).toBe(false);
    });

    it('returns false for PUBLIC_* / NEXT_PUBLIC_* keys', () => {
      expect(isLikelySecret('PUBLIC_URL', 'https://example.com')).toBe(false);
      expect(isLikelySecret('NEXT_PUBLIC_API_URL', 'https://api.example.com')).toBe(false);
    });

    it('returns false for short simple values', () => {
      expect(isLikelySecret('APP_NAME', 'myapp')).toBe(false);
      expect(isLikelySecret('NODE_ENV', 'production')).toBe(false);
      expect(isLikelySecret('LOG_LEVEL', 'info')).toBe(false);
    });
  });
});
