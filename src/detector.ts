/**
 * Heuristic detection of which .env values are likely secrets.
 *
 * Uses key name patterns, known secret prefixes, and entropy
 * analysis to determine whether a value should be encrypted.
 */

import { isEncrypted } from './crypto.js';

/** Key name substrings that indicate a secret (case-insensitive). */
const SECRET_KEY_PATTERNS: string[] = [
  'SECRET',
  'PASSWORD',
  'TOKEN',
  'KEY',
  'PRIVATE',
  'CREDENTIAL',
  'AUTH',
];

/** Exact key names that are always considered secrets. */
const SECRET_KEY_EXACT: Set<string> = new Set([
  'DATABASE_URL',
  'MONGO_URI',
  'REDIS_URL',
  'API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
]);

/** Key prefixes that indicate publicly exposed variables (not secrets). */
const PUBLIC_KEY_PREFIXES: string[] = [
  'PUBLIC_',
  'NEXT_PUBLIC_',
  'VITE_',
  'REACT_APP_',
];

/** Value prefixes that indicate a secret token. */
const SECRET_VALUE_PREFIXES: string[] = [
  'sk-',
  'pk-',
  'ghp_',
  'gho_',
  'glpat-',
  'xoxb-',
  'xoxp-',
  'AKIA',
  'shpat_',
  'whsec_',
];

/** Common non-secret values (lowercased for comparison). */
const NON_SECRET_VALUES: Set<string> = new Set([
  'true',
  'false',
  'yes',
  'no',
  'localhost',
  '127.0.0.1',
  'development',
  'staging',
  'production',
  'test',
]);

/**
 * Determine whether a .env key-value pair is likely a secret that should be encrypted.
 *
 * Detection rules (returns `true` if ANY match):
 * 1. Key contains SECRET, PASSWORD, TOKEN, KEY, PRIVATE, CREDENTIAL, or AUTH (case-insensitive).
 * 2. Key matches a known secret name exactly (DATABASE_URL, AWS_SECRET_ACCESS_KEY, etc.).
 * 3. Value starts with a known secret prefix (sk-, ghp_, AKIA, etc.).
 * 4. Value looks like a long random string (>=32 chars, >3.5 bits/char Shannon entropy).
 *
 * Returns `false` if:
 * - Value is empty.
 * - Value is a common non-secret (true, false, localhost, port number, env name).
 * - Value is already encrypted (envshield:v1:...).
 * - Key starts with a public prefix (PUBLIC_, NEXT_PUBLIC_, VITE_, REACT_APP_).
 *
 * @param key - The environment variable name.
 * @param value - The environment variable value.
 * @returns `true` if the value is likely a secret.
 */
export function isLikelySecret(key: string, value: string): boolean {
  // --- Early false returns ---

  // Empty value
  if (value === '') return false;

  // Already encrypted
  if (isEncrypted(value)) return false;

  // Public prefix on key
  const upperKey = key.toUpperCase();
  if (PUBLIC_KEY_PREFIXES.some((prefix) => upperKey.startsWith(prefix))) {
    return false;
  }

  // Common non-secret values
  const lowerValue = value.toLowerCase();
  if (NON_SECRET_VALUES.has(lowerValue)) return false;

  // Numeric port range (0-65535)
  if (/^\d+$/.test(value)) {
    const num = parseInt(value, 10);
    if (num >= 0 && num <= 65535) return false;
  }

  // --- Positive detection rules ---

  // Rule 1: Key name contains secret-related substring
  if (SECRET_KEY_PATTERNS.some((pattern) => upperKey.includes(pattern))) {
    return true;
  }

  // Rule 2: Exact key name match
  if (SECRET_KEY_EXACT.has(upperKey)) {
    return true;
  }

  // Rule 3: Value starts with known secret prefix
  if (SECRET_VALUE_PREFIXES.some((prefix) => value.startsWith(prefix))) {
    return true;
  }

  // Rule 4: High-entropy long string (likely a random token/key)
  if (value.length >= 32 && isHighEntropy(value)) {
    return true;
  }

  return false;
}

/**
 * Calculate Shannon entropy in bits per character.
 *
 * @param s - The string to analyze.
 * @returns Entropy in bits per character.
 */
function shannonEntropy(s: string): number {
  if (s.length === 0) return 0;

  const freq = new Map<string, number>();
  for (const ch of s) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }

  let entropy = 0;
  const len = s.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }

  return entropy;
}

/**
 * Check if a string looks like a high-entropy random value.
 * Uses Shannon entropy > 3.5 bits/char as the threshold.
 *
 * @param value - The string to test.
 * @returns `true` if the value has high entropy.
 */
function isHighEntropy(value: string): boolean {
  return shannonEntropy(value) > 3.5;
}
