/**
 * Key generation, storage, and resolution for envshield.
 *
 * Keys are resolved in order:
 * 1. Environment variable (ENVSHIELD_KEY or ENVSHIELD_KEY_{ENV})
 * 2. Key file on disk (.envshield/keys/{env}.key)
 * 3. Error with instructions
 *
 * Key files store 32 raw bytes. Env vars use base64 encoding.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';

/**
 * Generate a new 256-bit encryption key.
 *
 * @returns A 32-byte random Buffer.
 */
export function generateKey(): Buffer {
  return randomBytes(32);
}

/**
 * Derive the environment name suffix from a .env filename.
 *
 * @param envFile - Path to the .env file.
 * @returns The uppercased suffix (e.g., `"PRODUCTION"`) or `""` for plain `.env`.
 *
 * @example
 * ```ts
 * deriveEnvName('.env')            // ""
 * deriveEnvName('.env.production') // "PRODUCTION"
 * deriveEnvName('/app/.env.local') // "LOCAL"
 * ```
 */
export function deriveEnvName(envFile: string): string {
  const base = basename(envFile);

  // Match .env or .env.suffix
  const match = base.match(/^\.env(?:\.(.+))?$/);
  if (!match) {
    // Fallback: use the full basename (minus leading dot) uppercased
    return base.replace(/^\./, '').toUpperCase();
  }

  return match[1] ? match[1].toUpperCase() : '';
}

/**
 * Get the environment variable name that would hold the key for a given .env file.
 *
 * @param envFile - Path to the .env file.
 * @returns The env var name (e.g., `"ENVSHIELD_KEY"` or `"ENVSHIELD_KEY_PRODUCTION"`).
 */
export function keyEnvVar(envFile: string): string {
  const envName = deriveEnvName(envFile);
  return envName ? `ENVSHIELD_KEY_${envName}` : 'ENVSHIELD_KEY';
}

/**
 * Get the file path where a key would be stored on disk.
 *
 * @param envFile - Path to the .env file.
 * @returns The absolute path to the key file (e.g., `.envshield/keys/production.key`).
 */
export function keyPath(envFile: string): string {
  const envName = deriveEnvName(envFile);
  const keyFilename = envName ? `${envName.toLowerCase()}.key` : 'default.key';
  const dir = dirname(envFile);
  return join(dir, '.envshield', 'keys', keyFilename);
}

/**
 * Resolve the encryption key for a given .env file.
 *
 * Resolution order:
 * 1. Environment variable (`ENVSHIELD_KEY` or `ENVSHIELD_KEY_{ENV}`), base64-encoded.
 * 2. Key file on disk (`.envshield/keys/{env}.key`), raw 32 bytes.
 * 3. Throws with a helpful error message.
 *
 * @param envFile - Path to the .env file.
 * @returns The 32-byte encryption key.
 * @throws If no key can be found.
 */
export function resolveKey(envFile: string): Buffer {
  // 1. Check environment variable
  const varName = keyEnvVar(envFile);
  const envValue = process.env[varName];

  if (envValue) {
    const key = Buffer.from(envValue, 'base64');
    if (key.length !== 32) {
      throw new Error(
        `${varName} must be a base64-encoded 32-byte key (got ${key.length} bytes).`,
      );
    }
    return key;
  }

  // 2. Check key file on disk
  const filePath = keyPath(envFile);
  try {
    const key = readFileSync(filePath);
    if (key.length !== 32) {
      throw new Error(
        `Key file ${filePath} must be exactly 32 bytes (got ${key.length} bytes).`,
      );
    }
    return key;
  } catch (err: unknown) {
    if (err instanceof Error && 'code' in err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
      // File doesn't exist — fall through to error
    } else {
      throw err; // Re-throw unexpected errors (permission issues, etc.)
    }
  }

  // 3. No key found
  throw new Error(
    `No key found for ${envFile}. Run \`envshield init\` or set ${varName}.`,
  );
}

/**
 * Save an encryption key to disk for a given .env file.
 *
 * Creates the `.envshield/keys/` directory if it does not exist.
 * The key is stored as 32 raw bytes (not base64).
 *
 * @param envFile - Path to the .env file this key is for.
 * @param key - The 32-byte encryption key.
 */
export function saveKey(envFile: string, key: Buffer): void {
  const filePath = keyPath(envFile);
  const dir = dirname(filePath);

  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, key, { mode: 0o600 }); // Owner read/write only
}
