// Row D14b-5b (backlog 269 e): the five env names the CLI and web live adapters use are in the L1 secrets/variables table with who sets each.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rowL1 = readFileSync(path.join(root, 'docs', 'briefs', 'row-l1.md'), 'utf8');
const tableRows = rowL1.split('\n').filter((line) => line.startsWith('| A'));

describe('docs/briefs/row-l1.md secrets and variables table (D14b-5b / backlog 269 e)', () => {
  const expected: readonly (readonly [string, string])[] = [
    ['SNAPSHOT_SOURCE', 'Vercel'],
    ['SNAPSHOT_BLOB_ORIGIN', 'Vercel'],
    ['KV_REST_API_READ_ONLY_TOKEN', 'Vercel'],
    ['SNAPSHOT_REVALIDATE_URL', 'GitHub variable'],
    ['SNAPSHOT_DIR', 'GitHub Actions'],
  ];

  it.each(expected)('%s is listed with who sets it (%s)', (name, setter) => {
    const row = tableRows.find((line) => line.includes(`\`${name}\``));
    expect(row, `${name} in the table`).toBeDefined();
    expect(row).toContain(setter);
  });
});
