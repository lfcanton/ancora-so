import { is } from 'drizzle-orm';
import { getTableConfig, PgSequence, PgTable } from 'drizzle-orm/pg-core';
import type { Queryable } from '../migrate.ts';
import { LEDGER_TABLE } from '../migrate.ts';

/** Infrastructure tables owned by the migration machinery, not by db/schema: ignored by every helper. */
export const META_TABLES = [LEDGER_TABLE, 'migration_extensions'];
import * as schema from '../schema/index.ts';

export interface ExpectedTable {
  columns: Map<string, { type: string; notNull: boolean }>;
  /** Index name to { unique, columns, partial } for indexes, unique constraints and primary keys. */
  indexes: Map<string, { unique: boolean; columns: string[]; partial: boolean }>;
  checks: Set<string>;
  foreignKeys: Set<string>;
  uniqueConstraints: Set<string>;
  primaryKey: { name: string; columns: string[] };
}

export interface Expected {
  tables: Map<string, ExpectedTable>;
  sequences: Set<string>;
}

/** `numeric(4, 3)` and `numeric(4,3)` are the same type. */
export const normaliseType = (type: string): string => type.replaceAll(', ', ',');

/** What the Drizzle schema (db/schema) says the database must contain. */
export function expectedFromDrizzle(): Expected {
  const tables = new Map<string, ExpectedTable>();
  const sequences = new Set<string>();
  for (const value of Object.values(schema)) {
    if (is(value, PgSequence)) {
      sequences.add((value as unknown as { seqName: string }).seqName);
      continue;
    }
    if (!is(value, PgTable)) continue;
    const config = getTableConfig(value);
    const columns = new Map<string, { type: string; notNull: boolean }>();
    for (const column of config.columns) {
      columns.set(column.name, { type: normaliseType(column.getSQLType()), notNull: column.notNull });
    }
    const indexes = new Map<string, { unique: boolean; columns: string[]; partial: boolean }>();
    for (const index of config.indexes) {
      indexes.set(index.config.name as string, {
        unique: Boolean(index.config.unique),
        columns: index.config.columns.map((column) => (column as { name: string }).name),
        partial: index.config.where !== undefined,
      });
    }
    const uniqueConstraints = new Set<string>();
    // Column-level `.unique(name)` is not in `uniqueConstraints`.
    for (const column of config.columns) {
      if (column.isUnique) {
        const name = column.uniqueName as string;
        uniqueConstraints.add(name);
        indexes.set(name, { unique: true, columns: [column.name], partial: false });
      }
    }
    for (const constraint of config.uniqueConstraints) {
      const name = (constraint.name ?? constraint.getName()) as string;
      uniqueConstraints.add(name);
      indexes.set(name, { unique: true, columns: constraint.columns.map((column) => column.name), partial: false });
    }
    // Column-level primary keys are not in `primaryKeys`; they are named <table>_pkey.
    const composite = config.primaryKeys[0];
    const primaryKey = composite
      ? { name: composite.getName(), columns: composite.columns.map((column) => column.name) }
      : { name: `${config.name}_pkey`, columns: config.columns.filter((column) => column.primary).map((column) => column.name) };
    indexes.set(primaryKey.name, { unique: true, columns: primaryKey.columns, partial: false });
    tables.set(config.name, {
      columns,
      indexes,
      checks: new Set(config.checks.map((check) => check.name)),
      foreignKeys: new Set(config.foreignKeys.map((foreignKey) => foreignKey.getName())),
      uniqueConstraints,
      primaryKey,
    });
  }
  return { tables, sequences };
}

export interface ActualTable {
  columns: Map<string, { type: string; notNull: boolean }>;
  indexes: Map<string, { unique: boolean; columns: string[]; partial: boolean }>;
  checks: Set<string>;
  foreignKeys: Set<string>;
  uniqueConstraints: Set<string>;
  primaryKey: { name: string; columns: string[] } | null;
}

export interface Actual {
  tables: Map<string, ActualTable>;
  sequences: Set<string>;
  extensions: Set<string>;
}

/** What the database contains, read from the catalog. The migration ledger table is ignored. */
export async function readActual(client: Queryable): Promise<Actual> {
  const tables = new Map<string, ActualTable>();
  const table = (name: string): ActualTable => {
    let entry = tables.get(name);
    if (!entry) {
      entry = {
        columns: new Map(),
        indexes: new Map(),
        checks: new Set(),
        foreignKeys: new Set(),
        uniqueConstraints: new Set(),
        primaryKey: null,
      };
      tables.set(name, entry);
    }
    return entry;
  };

  const tableRows = await client.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> ALL($1::text[])`,
    [META_TABLES],
  );
  for (const row of tableRows.rows) table(row.relname);

  const columnRows = await client.query<{ relname: string; attname: string; type: string; notnull: boolean }>(
    `SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS notnull
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> ALL($1::text[]) AND a.attnum > 0 AND NOT a.attisdropped`,
    [META_TABLES],
  );
  for (const row of columnRows.rows) {
    table(row.relname).columns.set(row.attname, { type: normaliseType(row.type), notNull: row.notnull });
  }

  const constraintRows = await client.query<{ relname: string; conname: string; contype: string }>(
    `SELECT c.relname, k.conname, k.contype FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname <> ALL($1::text[])`,
    [META_TABLES],
  );
  for (const row of constraintRows.rows) {
    const entry = table(row.relname);
    if (row.contype === 'c') entry.checks.add(row.conname);
    else if (row.contype === 'f') entry.foreignKeys.add(row.conname);
    else if (row.contype === 'u') entry.uniqueConstraints.add(row.conname);
  }

  const indexRows = await client.query<{
    name: string;
    relname: string;
    indisunique: boolean;
    indisprimary: boolean;
    columns: string[];
    predicate: string | null;
  }>(
    `SELECT i.relname AS name, t.relname, ix.indisunique, ix.indisprimary,
            array(SELECT a.attname FROM unnest(ix.indkey) WITH ORDINALITY k(attnum, ord)
                   JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum ORDER BY k.ord)::text[] AS columns,
            pg_get_expr(ix.indpred, ix.indrelid) AS predicate
       FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public' AND t.relname <> ALL($1::text[])`,
    [META_TABLES],
  );
  for (const row of indexRows.rows) {
    const entry = table(row.relname);
    entry.indexes.set(row.name, { unique: row.indisunique, columns: row.columns, partial: row.predicate !== null });
    if (row.indisprimary) entry.primaryKey = { name: row.name, columns: row.columns };
  }

  const sequenceRows = await client.query<{ sequencename: string }>(
    `SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'`,
  );
  // Identity sequences belong to their table; only free-standing sequences count.
  const owned = await client.query<{ relname: string }>(
    `SELECT s.relname FROM pg_class s JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i')
      WHERE s.relkind = 'S'`,
  );
  const ownedNames = new Set(owned.rows.map((row) => row.relname));
  const sequences = new Set(sequenceRows.rows.map((row) => row.sequencename).filter((name) => !ownedNames.has(name)));

  const extensionRows = await client.query<{ extname: string }>(`SELECT extname FROM pg_extension`);
  return { tables, sequences, extensions: new Set(extensionRows.rows.map((row) => row.extname)) };
}

/**
 * A stable text description of the whole public schema (types, defaults, constraints, index
 * definitions, triggers, functions, sequences, extensions) and the contents of the two
 * singleton tables (unless `singletons: false`). Two databases with the same signature have an equivalent schema.
 * Columns are listed by name, not position: a rollback that re-adds a column puts it last, and column order is not significant.
 */
export async function schemaSignature(client: Queryable, options: { singletons?: boolean } = {}): Promise<string> {
  const q = async (text: string) =>
    (await client.query<Record<string, unknown>>(text, text.includes('$1') ? [META_TABLES] : undefined)).rows;
  const parts = {
    extensions: await q(`SELECT extname FROM pg_extension ORDER BY 1`),
    columns: await q(
      `SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
              a.attidentity, pg_get_expr(d.adbin, d.adrelid) AS default
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> ALL($1::text[]) AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attname`,
    ),
    constraints: await q(
      `SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname <> ALL($1::text[]) ORDER BY c.relname, k.conname`,
    ),
    indexes: await q(
      `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename <> ALL($1::text[]) ORDER BY 1, 2`,
    ),
    triggers: await q(
      `SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND NOT t.tgisinternal AND c.relname <> ALL($1::text[]) ORDER BY 1, 2`,
    ),
    functions: await q(
      `SELECT p.proname, md5(p.prosrc) AS body FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND $1::text[] IS NOT NULL ORDER BY 1`,
    ),
    sequences: await q(
      `SELECT sequencename, data_type, start_value, min_value, max_value, increment_by, cycle, cache_size
         FROM pg_sequences WHERE schemaname = 'public' AND $1::text[] IS NOT NULL ORDER BY 1`,
    ),
    // Views by their full definition (D1b: visible_postings), and every function's volatility.
    views: await q(
      `SELECT c.relname, pg_get_viewdef(c.oid, true) AS def FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm') AND c.relname <> ALL($1::text[]) ORDER BY 1`,
    ),
    functionVolatility: await q(
      `SELECT p.proname, p.provolatile, pg_get_function_result(p.oid) AS result FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND $1::text[] IS NOT NULL ORDER BY 1`,
    ),
    singletons: options.singletons === false ? null : {
      snapshotPointer: (await client.query(`SELECT id, g, cut_at::text FROM snapshot_pointer`).catch(() => ({ rows: null }))).rows,
      activePolicyVersion: (await client.query(`SELECT id, version, field_policy FROM active_policy_version`).catch(() => ({ rows: null }))).rows,
      visibilitySettings: (await client.query(`SELECT id, min_role_confidence::text, board_max_age::text FROM visibility_settings`).catch(() => ({ rows: null }))).rows,
    },
  };
  return JSON.stringify(parts, null, 1);
}

/**
 * One digest per public table (the ledger excluded): md5 over every row's JSON, minus the
 * columns in `exclude[table]`. Two equal digests mean the same rows with the same values.
 */
export async function tableDigests(client: Queryable, exclude: Record<string, string[]> = {}): Promise<Map<string, string>> {
  const names = await client.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> ALL($1::text[]) ORDER BY 1`,
    [META_TABLES],
  );
  const digests = new Map<string, string>();
  for (const { relname } of names.rows) {
    const result = await client.query<{ digest: string }>(
      `SELECT md5(coalesce(string_agg(r, '|' ORDER BY r), '')) AS digest
         FROM (SELECT (to_jsonb(t) - $1::text[])::text AS r FROM "${relname}" t) s`,
      [exclude[relname] ?? []],
    );
    digests.set(relname, result.rows[0].digest);
  }
  return digests;
}
