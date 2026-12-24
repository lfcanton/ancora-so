/**
 * Canonical JSON and SHA-256 of the snapshot builder (row D14a, contract C1). Pure: the same value always gives the same bytes.
 *
 * Canonical JSON: object keys sorted by code point at every depth, no whitespace, arrays keep their order, one `\n` at the end. `undefined` members are
 * left out (as `JSON.stringify` does); a non-finite number, a function or a symbol is refused: a blob that could not be read back must never be written.
 * The hash of a blob is the SHA-256 of exactly these bytes, so a file whose bytes are equal has an equal address (GB-15, immutable reuse).
 */
import { createHash } from 'node:crypto';

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function write(value: unknown, path: string): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${path} is not a finite number`);
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((item, index) => write(item === undefined ? null : item, `${path}[${index}]`)).join(',')}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, member]) => member !== undefined)
        .sort(([a], [b]) => compareKeys(a, b));
      return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${write(member, `${path}.${key}`)}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonicalJson: ${path} is a ${typeof value}`);
  }
}

/** The canonical text of a value, ending in one line feed. */
export function canonicalJson(value: unknown): string {
  return `${write(value, '$')}\n`;
}

const encoder = new TextEncoder();

/** The canonical bytes of a value (UTF-8). */
export function canonicalBytes(value: unknown): Uint8Array {
  return encoder.encode(canonicalJson(value));
}

/** Lower-case hex SHA-256 of bytes or text (text is UTF-8). */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}
