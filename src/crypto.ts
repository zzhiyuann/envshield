/**
 * AES-256-GCM encryption primitives for envshield.
 *
 * Token format: "envshield:v1:<iv-hex-24chars>:<ciphertext+authtag-base64>"
 * Uses node:crypto only — zero npm dependencies.
 */

import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const PREFIX = 'envshield:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // 96-bit IV for GCM
const AUTH_TAG_BYTES = 16;

/**
 * Generate a new 256-bit encryption key.
 * @returns A 32-byte random Buffer suitable for AES-256.
 */
export function generateKey(): Buffer {
  return randomBytes(32);
}

/**
 * Encrypt a plaintext string using AES-256-GCM.
 *
 * @param plaintext - The string to encrypt.
 * @param key - A 32-byte encryption key.
 * @returns A token in the format "envshield:v1:<iv-hex>:<ciphertext+tag-base64>".
 */
export function encrypt(plaintext: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  // Append the 16-byte auth tag to ciphertext before base64 encoding
  const payload = Buffer.concat([encrypted, authTag]);

  return `${PREFIX}${iv.toString('hex')}:${payload.toString('base64')}`;
}

/**
 * Decrypt an envshield token back to plaintext.
 *
 * @param token - An envshield token string produced by {@link encrypt}.
 * @param key - The same 32-byte key used for encryption.
 * @returns The original plaintext string.
 * @throws If the token format is invalid or the key is wrong.
 */
export function decrypt(token: string, key: Buffer): string {
  if (!isEncrypted(token)) {
    throw new Error('Invalid envshield token format');
  }

  const withoutPrefix = token.slice(PREFIX.length);
  const colonIdx = withoutPrefix.indexOf(':');

  if (colonIdx === -1) {
    throw new Error('Invalid envshield token format');
  }

  const ivHex = withoutPrefix.slice(0, colonIdx);
  const payloadB64 = withoutPrefix.slice(colonIdx + 1);

  if (ivHex.length !== IV_BYTES * 2) {
    throw new Error('Invalid envshield token format');
  }

  const iv = Buffer.from(ivHex, 'hex');
  const payload = Buffer.from(payloadB64, 'base64');

  if (payload.length < AUTH_TAG_BYTES) {
    throw new Error('Invalid envshield token format');
  }

  // Split payload into ciphertext and auth tag
  const ciphertext = payload.subarray(0, payload.length - AUTH_TAG_BYTES);
  const authTag = payload.subarray(payload.length - AUTH_TAG_BYTES);

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString('utf8');
  } catch {
    throw new Error('Decryption failed — wrong key?');
  }
}

/**
 * Check whether a value is an envshield-encrypted token.
 *
 * @param value - The string to test.
 * @returns `true` if the value starts with the envshield prefix.
 */
export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}
