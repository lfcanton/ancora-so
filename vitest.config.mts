import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': root,
    },
  },
  test: {
    include: [
      'app/**/*.test.{ts,tsx}',
      'components/**/*.test.{ts,tsx}',
      'db/**/*.test.ts',
      'eval/**/*.test.ts',
      'lib/**/*.test.{ts,tsx}',
      'pipeline/**/*.test.ts',
      'tests/**/*.test.{ts,tsx}',
    ],
    // Tests that need a real PostgreSQL run through `npm run test:db`, never through `npm test`.
    exclude: ['node_modules/**', '.next/**', 'e2e/**', '**/*.db.test.ts'],
    maxWorkers: 2,
  },
});
