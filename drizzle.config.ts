import { defineConfig } from 'drizzle-kit';

// Generates the "up" SQL only (db:generate). The "down" files are written by hand and the
// migrations are applied by db/migrate.ts, which tracks them in its own table.
export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema/index.ts',
  out: './db/migrations',
});
