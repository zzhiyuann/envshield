import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import { generateKey, resolveKey, saveKey, keyEnvVar, keyPath } from '../src/key-manager.js';

describe('keyEnvVar', () => {
  it('.env -> ENVSHIELD_KEY', () => {
    expect(keyEnvVar('.env')).toBe('ENVSHIELD_KEY');
  });

  it('.env.production -> ENVSHIELD_KEY_PRODUCTION', () => {
    expect(keyEnvVar('.env.production')).toBe('ENVSHIELD_KEY_PRODUCTION');
  });

  it('.env.staging -> ENVSHIELD_KEY_STAGING', () => {
    expect(keyEnvVar('.env.staging')).toBe('ENVSHIELD_KEY_STAGING');
  });
});

describe('key file management', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `envshield-test-${randomUUID()}`);
    fs.mkdirSync(tempDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('saveKey creates a key file in .envshield/keys/', () => {
    const key = generateKey();
    const envFile = path.join(tempDir, '.env');

    saveKey(envFile, key);

    const expectedPath = keyPath(envFile);
    expect(fs.existsSync(expectedPath)).toBe(true);

    // Key is stored as raw 32 bytes
    const savedContent = fs.readFileSync(expectedPath);
    expect(savedContent.length).toBe(32);
    expect(savedContent.equals(key)).toBe(true);
  });

  it('resolveKey finds saved key file', () => {
    const key = generateKey();
    const envFile = path.join(tempDir, '.env');

    saveKey(envFile, key);

    const resolved = resolveKey(envFile);
    expect(Buffer.isBuffer(resolved)).toBe(true);
    expect(resolved.equals(key)).toBe(true);
  });

  it('resolveKey finds key from env var (base64-encoded)', () => {
    const key = generateKey();
    const envFile = path.join(tempDir, '.env');
    const envVar = keyEnvVar(envFile);
    const originalValue = process.env[envVar];

    try {
      process.env[envVar] = key.toString('base64');
      const resolved = resolveKey(envFile);
      expect(Buffer.isBuffer(resolved)).toBe(true);
      expect(resolved.equals(key)).toBe(true);
    } finally {
      if (originalValue === undefined) {
        delete process.env[envVar];
      } else {
        process.env[envVar] = originalValue;
      }
    }
  });

  it('resolveKey prefers env var over file', () => {
    const fileKey = generateKey();
    const envKey = generateKey();
    const envFile = path.join(tempDir, '.env');

    saveKey(envFile, fileKey);

    const envVar = keyEnvVar(envFile);
    const originalValue = process.env[envVar];

    try {
      process.env[envVar] = envKey.toString('base64');
      const resolved = resolveKey(envFile);
      expect(resolved.equals(envKey)).toBe(true);
      expect(resolved.equals(fileKey)).toBe(false);
    } finally {
      if (originalValue === undefined) {
        delete process.env[envVar];
      } else {
        process.env[envVar] = originalValue;
      }
    }
  });

  it('resolveKey throws when no key found', () => {
    const envFile = path.join(tempDir, '.env');
    expect(() => resolveKey(envFile)).toThrow(/No key found/);
  });
});
