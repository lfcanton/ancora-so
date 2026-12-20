import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

export const NEXT_IMPORT =
  /(?:\bfrom\s+['"]next(?:\/[^'"]*)?['"]|\bimport\s*(?:\(\s*)?['"]next(?:\/[^'"]*)?['"]|\brequire\s*\(\s*['"]next(?:\/[^'"]*)?['"])/;

describe('portability (backlog 93)', () => {
  test('the regex catches static, dynamic, side-effect and require next/* imports', () => {
    const failing = [
      "import Link from 'next/link';",
      'import { useRouter } from "next/navigation";',
      "const headers = await import('next/headers');",
      "import 'next/server';",
      'import "next/server";',
      "const next = require('next/server');",
      "const next = require('next');",
      "export { x } from 'next/dist/server';",
    ];
    for (const source of failing) {
      expect(NEXT_IMPORT.test(source), source).toBe(true);
    }
    const passing = [
      "import Link from './next/link';",
      "const path = 'next/link';",
      "// next/link is only a comment here",
      "import { something } from 'nexter';",
    ];
    for (const source of passing) {
      expect(NEXT_IMPORT.test(source), source).toBe(false);
    }
  });

  test('no next/* import exists in lib/ or components/', () => {
    const files = [
      ...sourceFiles(join(root, 'lib')),
      ...sourceFiles(join(root, 'components')),
    ];
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (NEXT_IMPORT.test(text)) {
        offenders.push(relative(root, file));
      }
    }
    expect(offenders).toEqual([]);
  });
});
