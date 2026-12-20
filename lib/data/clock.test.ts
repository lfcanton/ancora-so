import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW } from './fixture';

const dataDir = fileURLToPath(new URL('.', import.meta.url));
// `source.ts` is the one intentional clock seam: `requestNow()` converts real
// elapsed time into the fixture's live clock (or the wall clock in W10).
const CLOCK_SEAM = join(dataDir, 'source.ts');

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
      files.push(full);
    }
  }
  return files;
}

const FORBIDDEN_CLOCK_READS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Date.now()', pattern: /\bDate\.now\s*\(/ },
  { name: 'new Date() with no argument', pattern: /\bnew\s+Date\s*\(\s*\)/ },
  { name: 'performance.now()', pattern: /\bperformance\.now\s*\(/ },
  { name: 'process.hrtime', pattern: /\bprocess\.hrtime\b/ },
];

describe('lib/data never reads the system clock', () => {
  it('source modules have no clock reads; callers inject now explicitly', () => {
    const files = sourceFiles(dataDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      if (file === CLOCK_SEAM) continue;
      const source = readFileSync(file, 'utf8');
      for (const { name, pattern } of FORBIDDEN_CLOCK_READS) {
        expect(
          pattern.test(source),
          `${file} contains forbidden ${name}`,
        ).toBe(false);
      }
    }
  });

  it('only the source swap seam (source.ts) reads the clock, for requestNow()', () => {
    const source = readFileSync(CLOCK_SEAM, 'utf8');
    expect(source).toContain('export function requestNow(): Date');
    const seamBody = source.slice(source.indexOf('export function requestNow'));
    // The seam only reaches the clock from requestNow; module-start capture
    // sits directly above it and nowhere else in lib/data.
    expect((source.match(/\bDate\.now\s*\(/g) ?? []).length).toBeLessThanOrEqual(2);
    expect((seamBody.match(/\bnew\s+Date\s*\(\s*\)/g) ?? []).length).toBe(1);
  });

  it('exports a fixed deterministic fixture clock', () => {
    expect(FIXTURE_NOW).toBe('2026-12-20T12:00:00.000Z');
    expect(Number.isNaN(Date.parse(FIXTURE_NOW))).toBe(false);
  });
});
