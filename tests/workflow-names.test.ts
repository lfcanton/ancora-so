// Row D14b-5b (backlog 269 e) and BK3 (backlog 276 e): the five env names the CLI and web live adapters use are in the stable names table (`docs/workflow-names.md`) with who sets each.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const namesDoc = readFileSync(path.join(root, 'docs', 'workflow-names.md'), 'utf8');
const tableRows = namesDoc.split('\n').filter((line) => line.startsWith('|') && !line.startsWith('| kind ') && !line.startsWith('|---'));

describe('docs/workflow-names.md env names (D14b-5b / backlog 269 e, BK3 / 276 e)', () => {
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
