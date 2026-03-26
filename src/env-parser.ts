/**
 * .env file parser that preserves comments, blank lines, and ordering.
 *
 * Parses KEY=VALUE pairs while retaining the original file structure
 * so encrypted values can be written back in-place without mangling.
 */

import { isEncrypted } from './crypto.js';

/** A single line from a .env file. */
export interface EnvLine {
  /** The kind of line. */
  type: 'comment' | 'blank' | 'pair';
  /** Original line text (used as fallback for serialization). */
  raw: string;
  /** Variable name (only for type 'pair'). */
  key?: string;
  /** Unquoted value (only for type 'pair'). */
  value?: string;
  /** Original quote style around the value. */
  quote?: '"' | "'" | '';
}

/**
 * Parse the content of a .env file into structured lines.
 *
 * Handles comments, blank lines, quoted values, `export` prefix,
 * inline comments, and multi-line double-quoted values.
 *
 * @param content - The raw .env file content as a string.
 * @returns An array of {@link EnvLine} objects preserving order and structure.
 */
export function parseEnvFile(content: string): EnvLine[] {
  const result: EnvLine[] = [];
  const rawLines = content.split('\n');
  let i = 0;

  while (i < rawLines.length) {
    const raw = rawLines[i];

    // Blank / whitespace-only line
    if (raw.trim() === '') {
      result.push({ type: 'blank', raw });
      i++;
      continue;
    }

    // Comment line
    if (raw.trimStart().startsWith('#')) {
      result.push({ type: 'comment', raw });
      i++;
      continue;
    }

    // KEY=VALUE pair
    const parsed = parsePairLine(raw, rawLines, i);
    if (parsed) {
      result.push(parsed.line);
      i = parsed.nextIndex;
      continue;
    }

    // Unrecognized — keep as comment to avoid data loss
    result.push({ type: 'comment', raw });
    i++;
  }

  return result;
}

/**
 * Serialize an array of {@link EnvLine} objects back into .env file content.
 *
 * Preserves comments and blank lines from the original parse.
 * Encrypted values are never quoted.
 *
 * @param lines - The structured lines to serialize.
 * @returns The .env file content as a string.
 */
export function serializeEnvFile(lines: EnvLine[]): string {
  return lines
    .map((line) => {
      if (line.type !== 'pair') {
        return line.raw;
      }
      return serializePair(line);
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface ParseResult {
  line: EnvLine;
  nextIndex: number;
}

/**
 * Attempt to parse a KEY=VALUE pair starting at line index `startIdx`.
 * Handles single-line and multi-line (double-quoted) values.
 */
function parsePairLine(
  raw: string,
  allLines: string[],
  startIdx: number,
): ParseResult | null {
  // Match optional `export `, key, `=`, and the rest
  const match = raw.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=(.*)/);
  if (!match) return null;

  const key = match[1];
  let rest = match[2];

  // Determine quoting
  const trimmedRest = rest.trimStart();

  // Double-quoted value (may span multiple lines)
  if (trimmedRest.startsWith('"')) {
    const afterOpenQuote = rest.slice(rest.indexOf('"') + 1);
    return parseDoubleQuoted(key, raw, afterOpenQuote, allLines, startIdx);
  }

  // Single-quoted value (single line, no escapes)
  if (trimmedRest.startsWith("'")) {
    const afterOpenQuote = rest.slice(rest.indexOf("'") + 1);
    const closeIdx = afterOpenQuote.indexOf("'");
    const value = closeIdx === -1 ? afterOpenQuote : afterOpenQuote.slice(0, closeIdx);
    return {
      line: { type: 'pair', raw, key, value, quote: "'" },
      nextIndex: startIdx + 1,
    };
  }

  // Unquoted value — strip inline comments
  rest = rest.trimStart();
  const value = stripInlineComment(rest);

  return {
    line: { type: 'pair', raw, key, value, quote: '' },
    nextIndex: startIdx + 1,
  };
}

/**
 * Parse a double-quoted value that may span multiple lines.
 * Handles escape sequences like \n, \", \\.
 */
function parseDoubleQuoted(
  key: string,
  firstRaw: string,
  afterOpenQuote: string,
  allLines: string[],
  startIdx: number,
): ParseResult {
  let collected = afterOpenQuote;
  let lineIdx = startIdx;

  // Look for the closing unescaped double quote
  const closeIdx = findClosingQuote(collected);

  if (closeIdx !== -1) {
    // Single-line double-quoted value
    const rawValue = collected.slice(0, closeIdx);
    const value = unescapeDoubleQuoted(rawValue);
    return {
      line: { type: 'pair', raw: firstRaw, key, value, quote: '"' },
      nextIndex: startIdx + 1,
    };
  }

  // Multi-line: accumulate lines until we find the closing quote
  const parts: string[] = [collected];
  lineIdx++;

  while (lineIdx < allLines.length) {
    const nextLine = allLines[lineIdx];
    const ci = findClosingQuote(nextLine);

    if (ci !== -1) {
      parts.push(nextLine.slice(0, ci));
      const fullRaw = allLines.slice(startIdx, lineIdx + 1).join('\n');
      const rawValue = parts.join('\n');
      const value = unescapeDoubleQuoted(rawValue);
      return {
        line: { type: 'pair', raw: fullRaw, key, value, quote: '"' },
        nextIndex: lineIdx + 1,
      };
    }

    parts.push(nextLine);
    lineIdx++;
  }

  // No closing quote found — treat the rest as the value
  const fullRaw = allLines.slice(startIdx, lineIdx).join('\n');
  const rawValue = parts.join('\n');
  const value = unescapeDoubleQuoted(rawValue);
  return {
    line: { type: 'pair', raw: fullRaw, key, value, quote: '"' },
    nextIndex: lineIdx,
  };
}

/** Find the index of the first unescaped double quote in `s`. Returns -1 if none. */
function findClosingQuote(s: string): number {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      i++; // skip escaped character
      continue;
    }
    if (s[i] === '"') {
      return i;
    }
  }
  return -1;
}

/** Process escape sequences in a double-quoted .env value. */
function unescapeDoubleQuoted(s: string): string {
  return s.replace(/\\(.)/g, (_match, ch: string) => {
    switch (ch) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case '"':
        return '"';
      case '\\':
        return '\\';
      default:
        return `\\${ch}`;
    }
  });
}

/**
 * Strip an inline comment from an unquoted value.
 * Inline comments start with ` #` (space then hash) or `\t#`.
 */
function stripInlineComment(s: string): string {
  // Match ` #` or `\t#` that is not inside quotes
  const match = s.match(/(?:^|[^\\])\s#/);
  if (match && match.index !== undefined) {
    const cutAt = match.index + (match[0].length - 2); // position before the space
    return s.slice(0, cutAt + 1).trimEnd();
  }
  return s.trimEnd();
}

/** Serialize a pair line back to string form. */
function serializePair(line: EnvLine): string {
  const key = line.key ?? '';
  const value = line.value ?? '';

  // Encrypted values are NEVER quoted
  if (isEncrypted(value)) {
    return `${key}=${value}`;
  }

  switch (line.quote) {
    case '"':
      return `${key}="${escapeDoubleQuoted(value)}"`;
    case "'":
      return `${key}='${value}'`;
    default:
      return `${key}=${value}`;
  }
}

/** Escape special characters for a double-quoted .env value. */
function escapeDoubleQuoted(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}
