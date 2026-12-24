import { defineConfig } from 'vitest/config';

// Tests on a REAL local PostgreSQL (D1a). Started by scripts/test-db.mjs, which sets
// JB_PG_ADMIN_URL; each test file creates and drops its own jb_test_<uuid> database.
export default defineConfig({
  test: {
    include: ['db/**/*.db.test.ts', 'eval/**/*.db.test.ts', 'pipeline/**/*.db.test.ts'],
    exclude: ['node_modules/**'],
    maxWorkers: 2,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
