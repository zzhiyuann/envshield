# envshield

**Encrypt .env values in place. Commit to git. No SaaS required.**

[![npm version](https://img.shields.io/npm/v/envshield.svg)](https://www.npmjs.com/package/envshield)
[![license](https://img.shields.io/npm/l/envshield.svg)](./LICENSE)
[![tests](https://img.shields.io/github/actions/workflow/status/zzhiyuann/envshield/ci.yml?label=tests)](https://github.com/zzhiyuann/envshield/actions)

---

Stop sharing secrets over Slack. Stop maintaining `.env.example` files and hoping
everyone has the right values. envshield encrypts individual secret values inside
your .env files so you can commit them directly to git -- key names stay readable,
values become ciphertext, and git diffs show exactly which secrets changed.

Your `.env` file goes from this:

```
DATABASE_URL=postgres://user:pass@host:5432/mydb
API_SECRET=sk-proj-abc123def456
PORT=3000
```

To this:

```
DATABASE_URL=envshield:v1:a1b2c3d4e5f6a1b2c3d4e5f6:K8xZp2...==
API_SECRET=envshield:v1:f6e5d4c3b2a1f6e5d4c3b2a1:Qm9vdC...==
PORT=3000
```

Key names stay in the clear. Non-secret values (ports, hostnames, feature flags) stay
untouched. Only values that look like secrets get encrypted. Your team shares one
encryption key, and everyone can read, diff, and merge `.env` files normally.

## Why envshield?

| | envshield | `.env.example` + DMs | Vault / AWS SSM | SOPS / age |
|---|---|---|---|---|
| **Setup time** | 30 seconds | N/A | Hours | Minutes |
| **Git-diffable secrets** | Yes | No secrets in git | No | Whole-file encrypted |
| **Key names visible** | Yes | Yes (no values) | N/A | No (SOPS: yes) |
| **Infrastructure needed** | None | None | Server + ACLs | GPG/age keys |
| **Per-value encryption** | Yes | N/A | N/A | SOPS: yes |
| **Auto-detects secrets** | Yes | Manual | Manual | Manual |

- **Zero infrastructure**: No servers, no SaaS, no cloud accounts. Just a CLI and a symmetric key.
- **Git-native workflow**: Encrypted `.env` files are committed alongside code. PRs show which secrets changed.
- **Smart detection**: Automatically identifies secrets by key name patterns (PASSWORD, TOKEN, SECRET), value patterns (sk-, ghp_, AKIA), and entropy analysis. Non-secrets stay plaintext.
- **Preserves structure**: Comments, blank lines, ordering, and quoting style are all preserved through encrypt/decrypt cycles.

## Quick Start

```bash
# Install
npm install -g envshield

# Initialize in your project (generates an encryption key)
envshield init

# Encrypt secrets in your .env file
envshield encrypt .env

# Decrypt when you need plaintext values
envshield decrypt .env

# Check encryption status
envshield status .env
```

`envshield init` automatically adds `.envshield/keys/` to your `.gitignore`.

Share the key with your team through a secure channel (1Password, etc.), or set it as an environment variable in CI:

```bash
export ENVSHIELD_KEY=$(base64 < .envshield/keys/default.key)
```

## How It Works

### Encryption scheme

envshield uses **AES-256-GCM** with a random 96-bit IV per value. Each encrypted value is self-contained:

```
envshield:v1:<iv-hex-24chars>:<ciphertext+authtag-base64>
```

- `envshield:v1:` -- prefix for version identification
- `<iv>` -- 12-byte initialization vector, hex-encoded (24 chars)
- `<ciphertext+authtag>` -- encrypted data + 16-byte GCM authentication tag, base64-encoded

Every encryption produces a unique token (different IV each time), even for the same plaintext. The GCM authentication tag ensures tamper detection -- any modification to the ciphertext will cause decryption to fail.

### File format

envshield modifies `.env` files in-place. Here is a before/after example:

**Before:**
```bash
# Database configuration
DATABASE_URL=postgres://admin:s3cret@db.example.com:5432/app
DB_POOL_SIZE=10

# Third-party APIs
STRIPE_SECRET_KEY=sk_live_abc123
NEXT_PUBLIC_APP_URL=https://myapp.com
```

**After `envshield encrypt`:**
```bash
# Database configuration
DATABASE_URL=envshield:v1:1a2b3c4d5e6f1a2b3c4d5e6f:R2l0SHViIGlzIGdyZWF0...==
DB_POOL_SIZE=10

# Third-party APIs
STRIPE_SECRET_KEY=envshield:v1:6f5e4d3c2b1a6f5e4d3c2b1a:U29tZSBiYXNlNjQgZW5j...==
NEXT_PUBLIC_APP_URL=https://myapp.com
```

Notice that `DB_POOL_SIZE` (a number), `NEXT_PUBLIC_APP_URL` (a public variable), comments, and blank lines are all preserved exactly.

### Key management

Keys are stored locally in `.envshield/keys/` or resolved from environment variables:

| .env file | Key file | Environment variable |
|---|---|---|
| `.env` | `.envshield/keys/default.key` | `ENVSHIELD_KEY` |
| `.env.production` | `.envshield/keys/production.key` | `ENVSHIELD_KEY_PRODUCTION` |
| `.env.staging` | `.envshield/keys/staging.key` | `ENVSHIELD_KEY_STAGING` |

Environment variables take precedence over key files. Keys are 256-bit (32 bytes), stored as raw bytes in key files and base64-encoded in environment variables.

## CLI Reference

### `envshield init`

Set up envshield in your project. Detects all `.env*` files and generates a key for each.

```bash
envshield init
```

Creates `.envshield/keys/` with a random 256-bit key per environment. Automatically adds `.envshield/keys/` to `.gitignore`.

### `envshield encrypt <file>`

Encrypt secret values in a `.env` file.

```bash
envshield encrypt .env                        # Auto-detect secrets (interactive)
envshield encrypt .env.production --all       # Encrypt all values
envshield encrypt .env --only DB_PASSWORD,API_KEY
envshield encrypt .env --except NODE_ENV,PORT
```

By default, only values detected as secrets are encrypted. Already-encrypted values are skipped (idempotent). Non-secret values (ports, booleans, public URLs) remain in plaintext.

### `envshield decrypt <file>`

Decrypt all encrypted values back to plaintext.

```bash
envshield decrypt .env                     # Decrypt in-place
envshield decrypt .env.production
envshield decrypt .env --stdout            # Print to stdout (never writes plaintext to disk)
envshield decrypt .env --stdout | grep DB  # Pipe decrypted output
```

### `envshield status`

Show encryption status of all `.env` files in the current directory.

```bash
envshield status
```

```
  .env.development     3/8 encrypted    key: ✓
  .env.production      7/8 encrypted    key: ✓
  .env.staging         0/6 encrypted    key: ✗ (set ENVSHIELD_KEY_STAGING)
```

## CI/CD Integration

### GitHub Actions

```yaml
name: Deploy
on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Decrypt secrets
        env:
          ENVSHIELD_KEY: ${{ secrets.ENVSHIELD_KEY }}
          ENVSHIELD_KEY_PRODUCTION: ${{ secrets.ENVSHIELD_KEY_PRODUCTION }}
        run: |
          npx envshield decrypt .env
          npx envshield decrypt .env.production

      - name: Deploy
        run: npm run deploy
```

### GitLab CI

```yaml
deploy:
  stage: deploy
  variables:
    ENVSHIELD_KEY: $ENVSHIELD_KEY
    ENVSHIELD_KEY_PRODUCTION: $ENVSHIELD_KEY_PRODUCTION
  script:
    - npx envshield decrypt .env
    - npx envshield decrypt .env.production
    - npm run deploy
  only:
    - main
```

Store `ENVSHIELD_KEY` in your CI provider's secret store (GitHub Secrets, GitLab CI Variables, etc.).

## Security

### Encryption details

- **Algorithm**: AES-256-GCM (authenticated encryption)
- **Key size**: 256 bits (32 bytes)
- **IV**: 96-bit random IV per value (never reused)
- **Authentication**: 128-bit GCM tag appended to ciphertext
- **Encoding**: IV is hex, ciphertext+tag is base64
- **Library**: Node.js built-in `node:crypto` (OpenSSL under the hood)

### Threat model

**What envshield protects against:**
- Secrets leaking through git history, git diffs, or repository exposure
- Accidental secret exposure in logs, error messages, or screenshots (encrypted values are opaque)
- Team members accessing secrets they should not see (if you use per-environment keys)

**What envshield does NOT protect against:**
- Compromised encryption key -- if an attacker has the key, they can decrypt everything
- Secrets in memory at runtime -- envshield is for storage, not runtime isolation
- Side-channel attacks on the machine running decrypt
- Key distribution -- you are responsible for securely sharing the key with your team

### Best practices

1. **Never commit key files.** Add `.envshield/keys/` to `.gitignore`.
2. **Use per-environment keys.** `.env.production` should use a different key than `.env.staging`.
3. **Rotate keys periodically.** Use `envshield rotate` to re-encrypt with a new key.
4. **Store keys in a secret manager.** Use 1Password, Bitwarden, or your CI provider's secret store.
5. **Audit access.** Since secrets are in git, you can use `git log` and `git blame` to see who changed what.

## FAQ

**Q: How is this different from SOPS?**
SOPS encrypts entire file values and requires GPG/age/cloud KMS setup. envshield encrypts individual `.env` values with a single symmetric key and zero infrastructure. SOPS is better for YAML/JSON configs; envshield is purpose-built for `.env` files.

**Q: Can I use different keys for different environments?**
Yes. Each `.env.*` file gets its own key. `envshield init .env.production` creates a separate key for production secrets.

**Q: What if I lose the encryption key?**
The encrypted values cannot be recovered without the key. Always back up your keys in a secure location (password manager, hardware security module, etc.).

**Q: Does envshield modify my `.env` file format?**
envshield preserves comments, blank lines, ordering, and quoting style. The only change is that secret values are replaced with `envshield:v1:...` tokens.

**Q: How does secret detection work?**
envshield uses a combination of key name patterns (SECRET, PASSWORD, TOKEN, etc.), value prefixes (sk-, ghp_, AKIA), and entropy analysis to detect secrets. Public keys (NEXT_PUBLIC_*, PUBLIC_*) are always skipped.

**Q: Can I encrypt specific values manually?**
Yes. Use `envshield encrypt .env --only KEY1,KEY2` to encrypt specific values, or `--except KEY1,KEY2` to exclude specific values. Already-encrypted values are always skipped.

## Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Write tests for your changes
4. Ensure all tests pass (`npm test`)
5. Submit a pull request

### Development

```bash
git clone https://github.com/zzhiyuann/envshield.git
cd envshield
npm install
npm test          # Run tests
npm run build     # Compile TypeScript
```

## License

[MIT](./LICENSE) -- Zhiyuan Wang
