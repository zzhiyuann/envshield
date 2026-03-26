#!/usr/bin/env node

/**
 * envshield CLI — Encrypt .env values in place.
 *
 * Commands:
 *   init              Set up project, generate keys
 *   encrypt <file>    Encrypt secret values
 *   decrypt <file>    Decrypt values
 *   status            Show encryption status
 *
 * Zero npm dependencies — only node:* modules.
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createInterface } from 'node:readline';
import { parseEnvFile, serializeEnvFile } from './env-parser.js';
import { encrypt, decrypt, isEncrypted, generateKey } from './crypto.js';
import { resolveKey, saveKey, keyEnvVar } from './key-manager.js';
import { isLikelySecret } from './detector.js';

// ---------------------------------------------------------------------------
// ANSI helpers (no chalk dependency)
// ---------------------------------------------------------------------------

const green = (s: string): string => `\x1b[32m${s}\x1b[0m`;
const red = (s: string): string => `\x1b[31m${s}\x1b[0m`;
const bold = (s: string): string => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`;
const yellow = (s: string): string => `\x1b[33m${s}\x1b[0m`;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VERSION = '0.1.0';
const KEYS_DIR = join('.envshield', 'keys');

// ---------------------------------------------------------------------------
// Help text
// ---------------------------------------------------------------------------

const HELP_TEXT = `
${bold('envshield')} — Encrypt .env values in place. Commit to git. No SaaS required.

${bold('Usage:')}
  envshield init                    Set up envshield in current project
  envshield encrypt <file>          Encrypt secret values in a .env file
  envshield decrypt <file>          Decrypt values in a .env file
  envshield status                  Show encryption status of all .env files

${bold('Options:')}
  --all                Encrypt all values (not just detected secrets)
  --only KEY1,KEY2     Encrypt only these keys
  --except KEY1,KEY2   Encrypt all except these keys
  --stdout             Output decrypted content to stdout (decrypt only)
  --help, -h           Show this help
  --version, -v        Show version

${bold('Examples:')}
  envshield init                              # Set up and generate keys
  envshield encrypt .env.production           # Encrypt secrets (interactive)
  envshield encrypt .env --all                # Encrypt everything
  envshield decrypt .env.production           # Decrypt in-place
  envshield decrypt .env --stdout | grep DB   # Pipe decrypted output

${bold('Environment Variables:')}
  ENVSHIELD_KEY                 Key for .env
  ENVSHIELD_KEY_PRODUCTION      Key for .env.production
  ENVSHIELD_KEY_STAGING         Key for .env.staging
`.trimStart();

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

interface ParsedArgs {
  command: string | undefined;
  positional: string[];
  flags: {
    help: boolean;
    version: boolean;
    all: boolean;
    only: string[];
    except: string[];
    stdout: boolean;
  };
}

function parseArgs(argv: string[]): ParsedArgs {
  // Skip node and script path
  const args = argv.slice(2);

  const flags = {
    help: false,
    version: false,
    all: false,
    only: [] as string[],
    except: [] as string[],
    stdout: false,
  };

  const positional: string[] = [];
  let command: string | undefined;

  let i = 0;
  while (i < args.length) {
    const arg = args[i];

    if (arg === '--help' || arg === '-h') {
      flags.help = true;
    } else if (arg === '--version' || arg === '-v') {
      flags.version = true;
    } else if (arg === '--all') {
      flags.all = true;
    } else if (arg === '--stdout') {
      flags.stdout = true;
    } else if (arg === '--only') {
      i++;
      if (i < args.length) {
        flags.only = args[i].split(',').map(s => s.trim()).filter(Boolean);
      }
    } else if (arg.startsWith('--only=')) {
      flags.only = arg.slice('--only='.length).split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--except') {
      i++;
      if (i < args.length) {
        flags.except = args[i].split(',').map(s => s.trim()).filter(Boolean);
      }
    } else if (arg.startsWith('--except=')) {
      flags.except = arg.slice('--except='.length).split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg.startsWith('-')) {
      // Unknown flag — ignore gracefully
      process.stderr.write(`${yellow('Warning')}: Unknown option '${arg}'\n`);
    } else if (command === undefined) {
      command = arg;
    } else {
      positional.push(arg);
    }

    i++;
  }

  return { command, positional, flags };
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

/** Find all .env* files in the current directory. */
function findEnvFiles(dir: string = '.'): string[] {
  try {
    const entries = readdirSync(dir);
    return entries
      .filter(f => {
        // Match .env and .env.* but not .envshield, .envrc, etc.
        if (f === '.env') return true;
        if (f.startsWith('.env.') && !f.startsWith('.envshield')) {
          // Reject common non-env dotfiles
          const suffix = f.slice(5);
          if (suffix === 'shield' || suffix.startsWith('shield')) return false;
          return true;
        }
        return false;
      })
      .filter(f => {
        // Only include regular files
        try {
          return statSync(join(dir, f)).isFile();
        } catch {
          return false;
        }
      })
      .sort();
  } catch {
    return [];
  }
}

/** Prompt the user for Y/n confirmation. Returns true for yes. */
async function confirm(message: string): Promise<boolean> {
  // Non-interactive: default to yes
  if (!process.stdin.isTTY) {
    return true;
  }

  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });

  return new Promise<boolean>((resolve) => {
    rl.question(`${message} ${dim('[Y/n]')} `, (answer) => {
      rl.close();
      const trimmed = answer.trim().toLowerCase();
      resolve(trimmed === '' || trimmed === 'y' || trimmed === 'yes');
    });
  });
}

/** Ensure .envshield/keys/ exists in .gitignore. */
function ensureGitignore(): void {
  const gitignorePath = '.gitignore';
  const entry = '.envshield/keys/';

  let content = '';
  if (existsSync(gitignorePath)) {
    content = readFileSync(gitignorePath, 'utf8');
    // Check if the entry already exists
    const lines = content.split('\n');
    if (lines.some(line => line.trim() === entry || line.trim() === '.envshield/keys')) {
      return; // Already present
    }
  }

  // Append the entry
  const separator = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  const comment = content.length === 0 ? '' : '\n';
  writeFileSync(gitignorePath, `${content}${separator}${comment}# envshield encryption keys (never commit)\n${entry}\n`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** `envshield init` — Set up project and generate keys. */
async function cmdInit(): Promise<number> {
  const envFiles = findEnvFiles();

  if (envFiles.length === 0) {
    process.stderr.write(
      `${yellow('No .env files found')} in the current directory.\n` +
      `Create a .env file first, then run ${bold('envshield init')} again.\n`
    );
    return 1;
  }

  // Create .envshield/keys/ directory
  mkdirSync(KEYS_DIR, { recursive: true });

  // Generate a key for each detected .env file
  const generated: string[] = [];
  for (const file of envFiles) {
    const key = generateKey();
    saveKey(file, key);
    generated.push(file);
  }

  // Update .gitignore
  ensureGitignore();

  // Print summary
  process.stdout.write(`\n${green('✓')} Initialized envshield.\n\n`);
  process.stdout.write(`  Generated keys for: ${bold(generated.join(', '))}\n`);
  process.stdout.write(`  Keys saved to: ${dim(KEYS_DIR + '/')}\n`);
  process.stdout.write(`  Added ${dim('.envshield/keys/')} to .gitignore\n\n`);
  process.stdout.write(`Run ${bold('envshield encrypt ' + envFiles[0])} to encrypt your first file.\n\n`);

  return 0;
}

/** `envshield encrypt <file>` — Encrypt secret values. */
async function cmdEncrypt(filePath: string, flags: ParsedArgs['flags']): Promise<number> {
  // Validate file exists
  if (!existsSync(filePath)) {
    process.stderr.write(`${red('Error')}: File not found: ${filePath}\n`);
    return 1;
  }

  // Parse .env file
  const raw = readFileSync(filePath, 'utf8');
  const lines = parseEnvFile(raw);

  // Resolve encryption key
  let key: Buffer;
  try {
    key = resolveKey(filePath);
  } catch (err) {
    const envVar = keyEnvVar(filePath);
    process.stderr.write(
      `${red('Error')}: No encryption key found for ${filePath}.\n` +
      `  Run ${bold('envshield init')} to generate keys, or set ${bold(envVar)}.\n`
    );
    return 1;
  }

  // Determine which keys to encrypt
  const kvLines = lines.filter(
    (line) => line.type === 'pair' && line.key !== undefined && line.value !== undefined && !isEncrypted(line.value)
  );

  if (kvLines.length === 0) {
    process.stdout.write(`${dim('No unencrypted values found in')} ${filePath}${dim('.')}\n`);
    return 0;
  }

  let keysToEncrypt: Set<string>;

  if (flags.only.length > 0) {
    // --only: encrypt only specified keys
    keysToEncrypt = new Set(flags.only);
  } else if (flags.except.length > 0) {
    // --except: encrypt all except specified keys
    const exceptSet = new Set(flags.except);
    keysToEncrypt = new Set(
      kvLines
        .filter(line => !exceptSet.has(line.key!))
        .map(line => line.key!)
    );
  } else if (flags.all) {
    // --all: encrypt everything
    keysToEncrypt = new Set(kvLines.map(line => line.key!));
  } else {
    // Interactive: auto-detect secrets and confirm
    const detected = kvLines.filter(line => isLikelySecret(line.key!, line.value!));

    if (detected.length === 0) {
      process.stdout.write(
        `${dim('No secrets auto-detected in')} ${filePath}${dim('.')}\n` +
        `Use ${bold('--all')} to encrypt all values, or ${bold('--only KEY1,KEY2')} to select manually.\n`
      );
      return 0;
    }

    // Show detected secrets
    process.stderr.write(`\n${bold('Detected secrets')} in ${filePath}:\n\n`);
    for (const line of detected) {
      const preview = line.value!.length > 40
        ? line.value!.slice(0, 37) + '...'
        : line.value!;
      process.stderr.write(`  ${green('•')} ${bold(line.key!)} = ${dim(preview)}\n`);
    }
    process.stderr.write('\n');

    // Confirm (skip if non-TTY)
    const proceed = await confirm(`Encrypt ${detected.length} value${detected.length === 1 ? '' : 's'}?`);
    if (!proceed) {
      process.stderr.write(`${dim('Aborted.')}\n`);
      return 0;
    }

    keysToEncrypt = new Set(detected.map(line => line.key!));
  }

  // Encrypt selected values
  let encryptedCount = 0;
  for (const line of lines) {
    if (
      line.type === 'pair' &&
      line.key !== undefined &&
      line.value !== undefined &&
      keysToEncrypt.has(line.key) &&
      !isEncrypted(line.value)
    ) {
      line.value = encrypt(line.value, key);
      encryptedCount++;
    }
  }

  if (encryptedCount === 0) {
    process.stdout.write(`${dim('No values matched for encryption.')}\n`);
    return 0;
  }

  // Write back
  const output = serializeEnvFile(lines);
  writeFileSync(filePath, output);

  process.stdout.write(
    `${green('✓')} Encrypted ${bold(String(encryptedCount))} value${encryptedCount === 1 ? '' : 's'} in ${filePath}. ${dim('Safe to commit.')}\n`
  );

  return 0;
}

/** `envshield decrypt <file>` — Decrypt values. */
async function cmdDecrypt(filePath: string, flags: ParsedArgs['flags']): Promise<number> {
  // Validate file exists
  if (!existsSync(filePath)) {
    process.stderr.write(`${red('Error')}: File not found: ${filePath}\n`);
    return 1;
  }

  // Parse .env file
  const raw = readFileSync(filePath, 'utf8');
  const lines = parseEnvFile(raw);

  // Resolve decryption key
  let key: Buffer;
  try {
    key = resolveKey(filePath);
  } catch (err) {
    const envVar = keyEnvVar(filePath);
    process.stderr.write(
      `${red('Error')}: No decryption key found for ${filePath}.\n` +
      `  Set ${bold(envVar)} or place the key file in ${dim(KEYS_DIR + '/')}.\n`
    );
    return 1;
  }

  // Decrypt encrypted values
  let decryptedCount = 0;
  for (const line of lines) {
    if (
      line.type === 'pair' &&
      line.value !== undefined &&
      isEncrypted(line.value)
    ) {
      try {
        line.value = decrypt(line.value, key);
        decryptedCount++;
      } catch (err) {
        process.stderr.write(
          `${red('Error')}: Failed to decrypt ${bold(line.key ?? '(unknown)')}: ${(err as Error).message}\n`
        );
        return 2;
      }
    }
  }

  if (decryptedCount === 0) {
    process.stdout.write(`${dim('No encrypted values found in')} ${filePath}${dim('.')}\n`);
    return 0;
  }

  const output = serializeEnvFile(lines);

  if (flags.stdout) {
    // Write decrypted content to stdout
    process.stdout.write(output);
  } else {
    // Write back to file
    writeFileSync(filePath, output);
    process.stdout.write(
      `${green('✓')} Decrypted ${bold(String(decryptedCount))} value${decryptedCount === 1 ? '' : 's'} in ${filePath}.\n`
    );
  }

  return 0;
}

/** `envshield status` — Show encryption status of all .env files. */
async function cmdStatus(): Promise<number> {
  const envFiles = findEnvFiles();

  if (envFiles.length === 0) {
    process.stderr.write(`${dim('No .env files found in the current directory.')}\n`);
    return 0;
  }

  process.stdout.write('\n');

  for (const file of envFiles) {
    const raw = readFileSync(file, 'utf8');
    const lines = parseEnvFile(raw);

    const pairs = lines.filter(line => line.type === 'pair' && line.key !== undefined);
    const encrypted = pairs.filter(line => line.value !== undefined && isEncrypted(line.value));

    // Check if key is available
    let hasKey = false;
    try {
      resolveKey(file);
      hasKey = true;
    } catch {
      // Key not available
    }

    const envVar = keyEnvVar(file);
    const keyStatus = hasKey
      ? green('✓')
      : red(`✗ (set ${envVar})`);

    // Pad filename for alignment
    const paddedFile = file.padEnd(24);
    const countStr = `${encrypted.length}/${pairs.length} encrypted`;

    process.stdout.write(`  ${paddedFile} ${countStr.padEnd(20)} key: ${keyStatus}\n`);
  }

  process.stdout.write('\n');
  return 0;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv);

  // --version flag takes precedence
  if (parsed.flags.version) {
    process.stdout.write(`envshield ${VERSION}\n`);
    return 0;
  }

  // --help flag or no command
  if (parsed.flags.help || parsed.command === undefined) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  switch (parsed.command) {
    case 'init':
      return cmdInit();

    case 'encrypt': {
      const file = parsed.positional[0];
      if (!file) {
        process.stderr.write(`${red('Error')}: Missing file argument.\n`);
        process.stderr.write(`Usage: envshield encrypt <file> [--all] [--only KEY1,KEY2] [--except KEY1,KEY2]\n`);
        return 1;
      }
      return cmdEncrypt(file, parsed.flags);
    }

    case 'decrypt': {
      const file = parsed.positional[0];
      if (!file) {
        process.stderr.write(`${red('Error')}: Missing file argument.\n`);
        process.stderr.write(`Usage: envshield decrypt <file> [--stdout]\n`);
        return 1;
      }
      return cmdDecrypt(file, parsed.flags);
    }

    case 'status':
      return cmdStatus();

    default:
      process.stderr.write(`${red('Error')}: Unknown command '${parsed.command}'.\n`);
      process.stderr.write(`Run ${bold('envshield --help')} for available commands.\n`);
      return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`${red('Internal error')}: ${(err as Error).message}\n`);
    process.exitCode = 2;
  });
