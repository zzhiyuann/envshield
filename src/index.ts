/**
 * envshield — Encrypt .env values in place.
 *
 * Public API for programmatic use. Import individual functions
 * to encrypt/decrypt values, parse .env files, or manage keys.
 *
 * @example
 * ```ts
 * import { encrypt, decrypt, generateKey } from 'envshield';
 *
 * const key = generateKey();
 * const token = encrypt('my-secret', key);
 * const plain = decrypt(token, key);
 * ```
 */

// Encryption primitives
export { encrypt, decrypt, isEncrypted, generateKey } from './crypto.js';

// .env file parsing and serialization
export { parseEnvFile, serializeEnvFile } from './env-parser.js';
export type { EnvLine } from './env-parser.js';

// Key management (resolve from file or env var, save to disk)
export { resolveKey, saveKey, keyEnvVar } from './key-manager.js';

// Secret auto-detection heuristics
export { isLikelySecret } from './detector.js';
