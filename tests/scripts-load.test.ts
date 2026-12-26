// Every `scripts/*.ts` CLI must LOAD under plain `node` (Node's type stripping), which is how `npm run ingest`, `purge`, `report`, `publish`, `freshness`, `plan:shards` and `gold:*` start. Vitest and `tsc` accept
// syntax Node refuses (parameter properties, enums, namespaces: `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`), so no other gate caught it (found by the S241 Checker). `erasableSyntaxOnly` in tsconfig.json now
// makes `npm run typecheck` refuse it; this test is the second line: it spawns plain `node` on each entry point with an EMPTY environment and an argument no script knows, so each one exits with
// its own one-line error (no database, no network, nothing written) and never with a syntax or module-loading error. `db/migrate.ts` and `db/seed.ts` are spawned the same way (D29, D30).
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `snapshot.ts` is the one CLI that runs under `tsx` (`npm run snapshot`): it reaches `lib/` modules with extensionless imports, which plain node does not resolve. Not a type-stripping issue.
const TSX_ONLY = new Set(['snapshot.ts']);
const entries = readdirSync(path.join(root, 'scripts')).filter((name) => name.endsWith('.ts') && !TSX_ONLY.has(name)).sort();
const entryPaths = [...entries.map((name) => path.join('scripts', name)), path.join('db', 'migrate.ts'), path.join('db', 'seed.ts')];

describe('scripts/*.ts entry points load with plain node', () => {
  it('finds the CLIs this test is about', () => {
    for (const name of ['ingest.ts', 'purge.ts', 'source.ts', 'board.ts', 'report.ts', 'publish.ts', 'freshness.ts', 'plan-shards.ts', 'gold-candidates.ts', 'import-seed.ts', 'rollout.ts']) expect(entries).toContain(name);
  });

  for (const entry of entryPaths) {
    it(`${entry} loads (no ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX, no module or syntax error)`, () => {
      const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', entry, '--load-test-unknown-flag'], {
        cwd: root,
        env: {} as NodeJS.ProcessEnv,
        encoding: 'utf8',
        timeout: 60_000,
      });
      const stderr = result.stderr ?? '';
      expect(result.error).toBeUndefined();
      expect(stderr).not.toMatch(/ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|SyntaxError|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|Cannot find module/);
    }, 90_000);
  }
});

describe('scripts/publish.ts loads the publisher and every adapter under plain node (D14b-5-3, backlog 247)', () => {
  it('imports the module and runs its exported load check with an empty environment, past the argument guard, with no connection', () => {
    const script = [
      "const mod = await import('./scripts/publish.ts');",
      'const core = await mod.loadCore();',
      'const names = [',
      "  'publishGeneration', 'createLedger', 'createBlobAdapter', 'createRedisAdapter', 'createRevalidateAdapter', 'buildGeneration', 'planPublication', 'readGeneration',",
      '];',
      "if (!names.every((name) => typeof core[name] === 'function')) { console.error('missing loaded function'); process.exit(2); }",
      "console.log('publish core and adapters loaded');",
    ].join(' ');
    const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', script], {
      cwd: root,
      env: {} as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('publish core and adapters loaded');
    expect(result.stderr).not.toMatch(/ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|SyntaxError|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|Cannot find module/);
  }, 90_000);
});

describe('scripts/check-workflows.mjs loads and runs with plain node (row D17)', () => {
  it('exits 0 with an empty environment and reports the checked workflows', () => {
    const result = spawnSync(process.execPath, ['scripts/check-workflows.mjs'], {
      cwd: root,
      env: {} as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toMatch(/check:workflows: 4 workflow files pass \(ci\.yml, ingest\.yml, purge\.yml, report\.yml\)/);
  });
});
