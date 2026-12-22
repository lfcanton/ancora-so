import { sql } from 'drizzle-orm';
import { bigint, boolean, check, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { inList } from './sql.ts';

/** Frozen industry enumeration (architecture §3, R8, amended by J36). */
export const INDUSTRIES = [
  'AI & data',
  'Banking & insurance',
  'Consumer & retail',
  'E-commerce',
  'Education',
  'Energy & climate',
  'Fintech',
  'Gaming & media',
  'Government & public',
  'Health',
  'Logistics & mobility',
  'Hardware & robotics',
  'Software & SaaS',
  'Travel & hospitality',
  'Agency & consultancy',
] as const;

export const companies = pgTable(
  'companies',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    /** Merges the same company across ATSs (architecture §4.8). Lower-case, see migration 0001. */
    canonicalDomain: text('canonical_domain').notNull().unique('companies_canonical_domain_uq'),
    /** ISO 3166-1 alpha-2, null when unknown. */
    country: text('country'),
    blocked: boolean('blocked').notNull().default(false),
    /** R7: hides the logo without hiding roles. */
    logoBlocked: boolean('logo_blocked').notNull().default(false),
    /** Frozen enum, null until the classifier sets it at discovery (J36). */
    industry: text('industry'),
    /** Our Blob copy of the company's own icon (J42); null means initials. */
    logoPath: text('logo_path'),
    logoFetchedAt: timestamp('logo_fetched_at', { withTimezone: true }),
    wikidataId: text('wikidata_id'),
    /** When the Wikidata facts were last refreshed (monthly, J41). */
    wikidataFetchedAt: timestamp('wikidata_fetched_at', { withTimezone: true }),
    founded: integer('founded'),
    hq: text('hq'),
    sizeBand: text('size_band'),
    website: text('website'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('companies_industry_check', sql`${t.industry} IS NULL OR ${inList(t.industry, INDUSTRIES)}`),
    // Domains merge companies across ATSs, so they are stored trimmed and lower-case (migration 0001).
    check(
      'companies_canonical_domain_check',
      sql`${t.canonicalDomain} <> '' AND ${t.canonicalDomain} = lower(btrim(${t.canonicalDomain}))`,
    ),
    check('companies_country_check', sql`${t.country} IS NULL OR ${t.country} ~ '^[A-Z]{2}$'`),
    check('companies_wikidata_id_check', sql`${t.wikidataId} IS NULL OR ${t.wikidataId} ~ '^Q[0-9]+$'`),
  ],
);
