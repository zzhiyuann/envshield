import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import { generateKey, encrypt, decrypt, isEncrypted } from '../src/crypto.js';
import { parseEnvFile, serializeEnvFile } from '../src/env-parser.js';

describe('integration: encrypt and decrypt .env file', () => {
  let tempDir: string;
  let envFilePath: string;
  const key = generateKey();

  const originalContent = [
    '# App configuration',
    'APP_NAME=myapp',
    'NODE_ENV=production',
    '',
    '# Database',
    'DATABASE_URL=postgres://user:pass@localhost:5432/mydb',
    'DB_PASSWORD=super-secret-password',
    '',
    '# API Keys',
    'API_SECRET=sk-proj-abc123def456',
    'PUBLIC_URL=https://example.com',
    'PORT=3000',
    '',
    '# Feature flags',
    'ENABLE_CACHE=true',
  ].join('\n');

  // Keys that should be encrypted (contain secret-like patterns)
  const secretKeys = new Set(['DATABASE_URL', 'DB_PASSWORD', 'API_SECRET']);
  // Keys that should NOT be encrypted (non-secrets, public, simple values)
  const nonSecretKeys = new Set(['APP_NAME', 'NODE_ENV', 'PUBLIC_URL', 'PORT', 'ENABLE_CACHE']);

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `envshield-integration-${randomUUID()}`);
    fs.mkdirSync(tempDir, { recursive: true });
    envFilePath = path.join(tempDir, '.env');
    fs.writeFileSync(envFilePath, originalContent, 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('full encrypt -> decrypt cycle preserving structure', () => {
    // Step 1: Parse the original file
    const lines = parseEnvFile(originalContent);

    // Step 2: Encrypt secret values
    const encryptedLines = lines.map((line) => {
      if (line.type !== 'pair' || !line.value) return line;
      if (secretKeys.has(line.key!)) {
        return { ...line, value: encrypt(line.value, key) };
      }
      return line;
    });

    // Step 3: Serialize the encrypted file
    const encryptedContent = serializeEnvFile(encryptedLines);
    fs.writeFileSync(envFilePath, encryptedContent, 'utf8');

    // Step 4: Verify encrypted values have envshield:v1: prefix
    const rereadLines = parseEnvFile(encryptedContent);
    for (const line of rereadLines) {
      if (line.type !== 'pair') continue;
      if (secretKeys.has(line.key!)) {
        expect(isEncrypted(line.value!)).toBe(true);
        expect(line.value!.startsWith('envshield:v1:')).toBe(true);
      }
    }

    // Step 5: Verify non-secret values are unchanged
    for (const line of rereadLines) {
      if (line.type !== 'pair') continue;
      if (nonSecretKeys.has(line.key!)) {
        expect(isEncrypted(line.value!)).toBe(false);
      }
    }

    // Step 6: Decrypt the file
    const decryptedLines = rereadLines.map((line) => {
      if (line.type !== 'pair' || !line.value) return line;
      if (isEncrypted(line.value)) {
        return { ...line, value: decrypt(line.value, key) };
      }
      return line;
    });

    const decryptedContent = serializeEnvFile(decryptedLines);

    // Step 7: Verify original values are restored
    const finalLines = parseEnvFile(decryptedContent);
    const originalLines = parseEnvFile(originalContent);

    for (let i = 0; i < originalLines.length; i++) {
      const orig = originalLines[i];
      const final_ = finalLines[i];
      expect(final_.type).toBe(orig.type);
      if (orig.type === 'pair') {
        expect(final_.key).toBe(orig.key);
        expect(final_.value).toBe(orig.value);
      }
    }

    // Step 8: Verify file structure (comments, blank lines) preserved
    const commentCount = finalLines.filter((l) => l.type === 'comment').length;
    const blankCount = finalLines.filter((l) => l.type === 'blank').length;
    const pairCount = finalLines.filter((l) => l.type === 'pair').length;

    const origComments = originalLines.filter((l) => l.type === 'comment').length;
    const origBlanks = originalLines.filter((l) => l.type === 'blank').length;
    const origPairs = originalLines.filter((l) => l.type === 'pair').length;

    expect(commentCount).toBe(origComments);
    expect(blankCount).toBe(origBlanks);
    expect(pairCount).toBe(origPairs);
  });

  it('encrypt is idempotent (re-encrypting already-encrypted values does not double-encrypt)', () => {
    const lines = parseEnvFile(originalContent);

    // First encryption pass
    const firstPass = lines.map((line) => {
      if (line.type !== 'pair' || !line.value) return line;
      if (secretKeys.has(line.key!) && !isEncrypted(line.value)) {
        return { ...line, value: encrypt(line.value, key) };
      }
      return line;
    });

    // Second encryption pass (should not change anything)
    const secondPass = firstPass.map((line) => {
      if (line.type !== 'pair' || !line.value) return line;
      if (secretKeys.has(line.key!) && !isEncrypted(line.value)) {
        return { ...line, value: encrypt(line.value, key) };
      }
      return line;
    });

    // All encrypted values should be identical (not double-encrypted)
    for (let i = 0; i < firstPass.length; i++) {
      if (firstPass[i].type === 'pair' && secretKeys.has(firstPass[i].key!)) {
        expect(secondPass[i].value).toBe(firstPass[i].value);
      }
    }
  });

  it('preserves comment text exactly', () => {
    const lines = parseEnvFile(originalContent);

    // Encrypt secrets
    const encryptedLines = lines.map((line) => {
      if (line.type !== 'pair' || !line.value) return line;
      if (secretKeys.has(line.key!) && !isEncrypted(line.value)) {
        return { ...line, value: encrypt(line.value, key) };
      }
      return line;
    });

    const encryptedContent = serializeEnvFile(encryptedLines);
    const reparsed = parseEnvFile(encryptedContent);

    const origComments = lines.filter((l) => l.type === 'comment').map((l) => l.raw);
    const newComments = reparsed.filter((l) => l.type === 'comment').map((l) => l.raw);

    expect(newComments).toEqual(origComments);
  });
});
