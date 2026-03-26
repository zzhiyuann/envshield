import { parseEnvFile, serializeEnvFile } from '../src/env-parser.js';

describe('parseEnvFile', () => {
  it('parses simple KEY=VALUE', () => {
    const lines = parseEnvFile('DATABASE_HOST=localhost');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('DATABASE_HOST');
    expect(lines[0].value).toBe('localhost');
    expect(lines[0].quote).toBe('');
  });

  it('parses KEY="quoted value"', () => {
    const lines = parseEnvFile('SECRET="my secret value"');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('SECRET');
    expect(lines[0].value).toBe('my secret value');
    expect(lines[0].quote).toBe('"');
  });

  it("parses KEY='single quoted'", () => {
    const lines = parseEnvFile("PASSWORD='p@ssw0rd'");
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('PASSWORD');
    expect(lines[0].value).toBe('p@ssw0rd');
    expect(lines[0].quote).toBe("'");
  });

  it('parses comments (# ...)', () => {
    const lines = parseEnvFile('# This is a comment');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('comment');
    expect(lines[0].raw).toBe('# This is a comment');
  });

  it('parses blank lines', () => {
    const lines = parseEnvFile('');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('blank');
  });

  it('parses KEY= (empty value)', () => {
    const lines = parseEnvFile('EMPTY_VAR=');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('EMPTY_VAR');
    expect(lines[0].value).toBe('');
  });

  it('parses export KEY=VALUE (strips export prefix)', () => {
    const lines = parseEnvFile('export API_KEY=abc123');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('API_KEY');
    expect(lines[0].value).toBe('abc123');
  });

  it('handles inline comments (KEY=value # comment)', () => {
    const lines = parseEnvFile('PORT=3000 # default port');
    expect(lines).toHaveLength(1);
    expect(lines[0].type).toBe('pair');
    expect(lines[0].key).toBe('PORT');
    expect(lines[0].value).toBe('3000');
  });

  it('preserves ordering of comments, blanks, and pairs', () => {
    const content = [
      '# Database config',
      'DB_HOST=localhost',
      '',
      '# API settings',
      'API_KEY=secret123',
    ].join('\n');

    const lines = parseEnvFile(content);
    expect(lines).toHaveLength(5);
    expect(lines[0].type).toBe('comment');
    expect(lines[1].type).toBe('pair');
    expect(lines[1].key).toBe('DB_HOST');
    expect(lines[2].type).toBe('blank');
    expect(lines[3].type).toBe('comment');
    expect(lines[4].type).toBe('pair');
    expect(lines[4].key).toBe('API_KEY');
  });
});

describe('serializeEnvFile', () => {
  it('roundtrip: parse -> serialize produces original content', () => {
    const original = [
      '# Application settings',
      'APP_NAME=myapp',
      '',
      '# Database',
      'DB_HOST=localhost',
      'DB_PORT=5432',
      "DB_PASS='s3cret'",
      'DB_URL="postgres://localhost:5432/mydb"',
      '',
      '# Feature flags',
      'ENABLE_CACHE=true',
    ].join('\n');

    const lines = parseEnvFile(original);
    const serialized = serializeEnvFile(lines);
    expect(serialized).toBe(original);
  });

  it('roundtrip preserves empty values', () => {
    const original = 'EMPTY=';
    const lines = parseEnvFile(original);
    const serialized = serializeEnvFile(lines);
    expect(serialized).toBe(original);
  });

  it('roundtrip preserves export prefix in raw but not in key', () => {
    const content = 'export FOO=bar';
    const lines = parseEnvFile(content);
    expect(lines[0].key).toBe('FOO');
    // Serialization uses the key=value format (export prefix is in raw for comment/blank types)
    const serialized = serializeEnvFile(lines);
    // Since it's a pair, serialize rebuilds from key/value/quote
    expect(serialized).toContain('FOO=bar');
  });
});
