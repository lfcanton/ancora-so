import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { tokenCheckConfigs } from './eslint/token-check.mjs';
import { dataImportBoundaryConfigs } from './eslint/data-import-boundary.mjs';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  ...tokenCheckConfigs,
  ...dataImportBoundaryConfigs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'storybook-static/**',
    'next-env.d.ts',
    'playwright-report/**',
    'test-results/**',
    'prototypes/**',
    'lint-fixtures/**',
  ]),
]);
