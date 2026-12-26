// Reference data, never part of a migration (J17, J102). Idempotent: it inserts missing
// rows only, so it never flips a family that someone enabled later, and it can run again.
// Also loads geo_cities from pipeline/fields/places/cities.tsv (D10g, upsert).
//
//   node db/seed.ts [--url postgres://…]    default: the local server
//   remote (L1, D30): up with the URL in the environment variable DATABASE_URL,
//   ALLOW_REMOTE_DB=1 (exact), a direct (non -pooler) host and TLS asked in the URL
//   (sslmode=require, verify-ca or verify-full; anything else or none is refused):
//
//     DATABASE_URL=postgres://…/db?sslmode=require ALLOW_REMOTE_DB=1 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON db/seed.ts
//
//   Without DATABASE_URL the local-only behaviour above is unchanged (`--url` and JB_DATABASE_URL
//   always assert loopback). No message prints the URL, a user name, a password or a token: at most
//   a host name, when needed. The seed only inserts missing reference rows (no DDL, no extension);
//   geo_cities is upserted in batches of 1,000 on the same connection.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { FIELDS, ROLES } from '../lib/taxonomy.ts';
import { redactSecrets, resolveRemoteAwareUrl } from './databaseUrl.ts';
import type { Queryable } from './migrate.ts';
import { seedGeoCities } from './seedGeo.ts';

/** The eleven sources whose terms were read: five in S3a–e (docs/research.md §2.1a), Workday in S3i (§2.1c, J124), Workable in S3f and Teamtailor in S3g (§2.1d, D26a, D26b), Pinpoint, BambooHR and Breezy in S3j (§2.1e, J139, J145, D28a, D28b, D28c). */
export const SEEDED_SOURCES = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday', 'workable', 'teamtailor', 'pinpoint', 'bamboohr', 'breezy'] as const;

const DEFAULT_TERMS_NOTES = 'Seeded off (J102). Terms verdict: docs/research.md §2.1a. Turn on only after a terms check passes.';

/**
 * A source whose terms check has a date and a note of its own (the five of §2.1a keep the default note and no date). Workable (S3f, J134, row D26a) and Teamtailor (S3g, J134, row D26b): Unclear, low risk,
 * eligible; the summary switch stays OFF until the adapter row is accepted (J102). The date is the day the terms, robots.txt and the live check were done.
 */
export const SEEDED_TERMS: Readonly<Record<string, { readonly termsCheckedAt: string; readonly notes: string }>> = {
  // Workday (S3i, J123, J124 O1, row D27a): the one source whose terms verdict is MEDIUM risk. `enabled` stays true (the column default): the off switch is `npm run source -- disable workday --reason "..."`.
  workday: {
    termsCheckedAt: '2026-12-24T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false. S3i verdict (docs/research.md §2.1c): Unclear, MEDIUM risk (not Forbidden): the Workday website terms of 2026-08-13 ban bots, scraping and applications that interact with their Sites without consent, whether customer-hosted myworkdayjobs.com sites are "Sites" is unverified, and one tenant answered with a Cloudflare bot challenge. ' +
      'J124 O1 (founder, 2026-12-24) lets Workday in on conditions: a curated opt-in tenant list (pipeline/adapters/workday/tenants.json, a human adds each tenant with evidence), our own robots check per tenant, a challenged host reads "not checked" and never zero jobs, and relative dates shown only relative to the check time. ' +
      'The whole source can be stopped and hidden at any time with `npm run source -- disable workday --reason "..."` (ats_terms.enabled).',
  },
  workable: {
    termsCheckedAt: '2026-12-24T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false until the adapter row D26a is accepted. Terms verdict: Unclear, low risk, eligible (docs/research.md §2.1d "Workable (S3f)", J134): no clause on scraping in the customer or job-board terms; ' +
      'the help center lists the public endpoints. robots.txt of apply.workable.com: Content-Signal ai-train=no, ai-input=yes (search=yes), empty Disallow, no Crawl-delay; whether a summary counts as ai-input is unverified. ' +
      'Employers may object: companies.blocked hides one company (fetching goes on), a board at tier gone is never fetched again; ats_terms.allow_summary only switches the summary text, so the whole source is switched off by taking its boards to tier gone or out of the registry.',
  },
  teamtailor: {
    termsCheckedAt: '2026-12-24T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false until the adapter row D26b is accepted. Terms verdict: Unclear, low risk, eligible (docs/research.md §2.1d "Teamtailor (S3g)", J134): the Teamtailor Terms and Conditions are a customer contract with no clause on scraping; ' +
      'the support article "RSS feed: how-to guide" documents the public feed per career site ("all of the data is publicly available"). robots.txt of a tenant (bakkenbaeck.teamtailor.com): Content-Signal search=yes, ai-train=no, ai-input=yes, /jobs.rss not disallowed, no Crawl-delay; ' +
      'each tenant edits its own file (a named bot is already blocked there), so the per-host robots gate decides every request; whether a summary counts as ai-input is unverified. ' +
      'Employers may object: companies.blocked hides one company (fetching goes on), a board at tier gone is never fetched again; ats_terms.allow_summary only switches the summary text, so the whole source is switched off by taking its boards to tier gone or out of the registry.',
  },
  // Pinpoint (S3j-1, J139, row D28a): Unclear, LOW risk, eligible. The feed has no posting date at all.
  pinpoint: {
    termsCheckedAt: '2026-12-25T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false until the adapter row D28a is accepted. Terms verdict: Unclear, low risk, eligible (docs/research.md §2.1e "Pinpoint (S3j-1)", J139): the Acceptable Use Policy and the Sales Agreement bind customers and users of the product and say nothing on bots or third-party reading of a careers feed; ' +
      'the vendor docs (developers.pinpointhq.com, "Job Postings JSON Endpoint") describe postings.json as a no-authentication resource for an employer\'s own developers. robots.txt of a tenant (workwithus.pinpointhq.com): User-Agent *, Disallow /mydata, /admin and /companies, /postings.json not disallowed, no Crawl-delay; ' +
      'each tenant sets its own file, so the per-host robots gate decides every request. THE FEED HAS NO POSTING DATE (no posted, created or updated date anywhere): postedAt is always unknown, so a listing can only say when ancora first saw it, never "posted on". ' +
      'Employers may object: companies.blocked hides one company (fetching goes on), a board at tier gone is never fetched again; the whole source can be stopped with `npm run source -- disable pinpoint --reason "..."` (ats_terms.enabled); ats_terms.allow_summary only switches the summary text.',
  },
  // BambooHR (S3j-2, J145 O3, row D28b): the second source whose terms verdict is MEDIUM risk. `enabled` stays true (the column default): the off switch is `npm run source -- disable bamboohr --reason "..."`.
  bamboohr: {
    termsCheckedAt: '2026-12-25T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false until the adapter row D28b is accepted. S3j Unclear, MEDIUM risk (docs/research.md §2.1e "BambooHR (S3j-2)"): the BambooHR Terms of Service (last updated 2026-09-18) §4.2 bar "any robot, spider, other automated device" used "to monitor or copy any content from the Service", ' +
      'the documented API needs a customer key that "may not be used for any third-party integrations", and the public careers JSON (/careers/list, /careers/{id}/detail) is not documented by the vendor; whether a customer\'s public careers site is "the Service" is unverified. ' +
      'J145 O3 (founder, 2026-12-25) lets BambooHR in on the J124 conditions and accepts the MEDIUM terms risk: a curated opt-in tenant list (pipeline/adapters/bamboohr/tenants.json, a human adds each tenant with evidence), the tenant\'s own robots.txt decides every request, ' +
      'a challenged host reads "not checked" and never zero jobs, and a redirect (a wrong slug and a switched-off careers page look the same: 302 to www.bamboohr.com) is "not checked", never zero jobs and never proof the tenant is gone. ' +
      'robots.txt of a tenant (avolution.bamboohr.com): User-Agent *, empty Disallow, no Crawl-delay; requests are one at a time, at least 2 s apart. ' +
      'The whole source can be stopped and hidden at any time with `npm run source -- disable bamboohr --reason "..."` (ats_terms.enabled); ats_terms.allow_summary only switches the summary text.',
  },
  // Breezy (S3j-3, J145 O3, row D28c): the third source whose terms verdict is MEDIUM risk. `enabled` stays true (the column default): the off switch is `npm run source -- disable breezy --reason "..."`.
  breezy: {
    termsCheckedAt: '2026-12-26T00:00:00Z',
    notes:
      'Seeded off (J102): allow_summary stays false until the adapter row D28c is accepted. S3j-3 Unclear, MEDIUM risk; J145 O3 founder accepted; terms (2026-08-10) bar access "other than our publicly supported interfaces (for example, \'scraping\')"; /json is undocumented; list has no description (docs/research.md §2.1e "Breezy (S3j-3)"). ' +
      'J145 O3 (founder, 2026-12-25) lets Breezy in on the J124 conditions and accepts the MEDIUM terms risk: a curated opt-in tenant list (pipeline/adapters/breezy/tenants.json, a human adds each tenant with evidence), the tenant\'s own robots.txt decides every request, a challenged host reads "not checked" and never zero jobs, ' +
      'a redirect is "not checked" (never zero jobs and never proof the tenant is gone), one request at a time at least 2 s apart, and the posted date is only shown as stated when it is a real absolute instant not more than one day ahead. ' +
      'robots.txt of a tenant (mapon.breezy.hr): User-Agent *, empty Disallow, /json not disallowed, no Crawl-delay. The feed has no description: descriptionText is empty and nothing is invented from other fields; salary is free text and is never parsed or stored. ' +
      'The whole source can be stopped and hidden at any time with `npm run source -- disable breezy --reason "..."` (ats_terms.enabled); ats_terms.allow_summary only switches the summary text.',
  },
};

/**
 * role_taxonomy from lib/taxonomy.ts (one source of roles): every role of every configured
 * field, enabled only when the field is live. In R1 that is the design family alone (J17).
 * ats_terms: one row per seeded source with `allow_summary = false` (J102) and `enabled = true` (the column default, row D27a: seeding never switches a source off, and a re-seed never switches one back on because it inserts missing rows only); Workday's, Workable's, Teamtailor's, Pinpoint's, BambooHR's and Breezy's also carry the date of its terms check and their own note (`SEEDED_TERMS`).
 */
export async function seedReferenceData(client: Queryable): Promise<{ roles: number; sources: number }> {
  const liveFields = new Set(FIELDS.filter((field) => field.status === 'live').map((field) => field.key));
  let roles = 0;
  for (const role of ROLES) {
    const result = await client.query(
      `INSERT INTO role_taxonomy (family, role, enabled) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [role.field, role.key, liveFields.has(role.field)],
    );
    roles += result.rowCount ?? 0;
  }
  let sources = 0;
  for (const ats of SEEDED_SOURCES) {
    const own = SEEDED_TERMS[ats];
    const result = await client.query(
      `INSERT INTO ats_terms (ats, allow_summary, terms_checked_at, notes) VALUES ($1, false, $2::timestamptz, $3) ON CONFLICT DO NOTHING`,
      [ats, own?.termsCheckedAt ?? null, own?.notes ?? DEFAULT_TERMS_NOTES],
    );
    sources += result.rowCount ?? 0;
  }
  return { roles, sources };
}

export interface SeedArgs {
  readonly url?: string;
}

/** Command line: `[--url <postgres url>]`. Strict: a valueless `--url` or unknown option is an error. */
export function parseSeedArgs(argv: readonly string[]): SeedArgs {
  let url: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--url' || argument.startsWith('--url=')) {
      const value = argument === '--url' ? argv[index + 1] : argument.slice('--url='.length);
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new Error('--url needs a value: --url postgres://user@127.0.0.1:port/database');
      }
      url = value;
      if (argument === '--url') index += 1;
    } else if (argument.startsWith('-')) {
      throw new Error(`Unknown option ${argument}. Usage: node db/seed.ts [--url postgres://…]`);
    } else {
      throw new Error(`Unexpected argument ${argument}. Usage: node db/seed.ts [--url postgres://…]`);
    }
  }
  return { url };
}

export type SeedClient = Queryable & Pick<pg.Client, 'connect' | 'end'>;
export type SeedConnector = (url: string) => SeedClient;

export interface SeedCliIo {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly connector?: SeedConnector;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

/** The seed command line as a function: returns the exit code, never throws, prints the counts line or one error line. */
export async function runSeed(argv: string[], io: SeedCliIo = {}): Promise<number> {
  const env = io.env ?? process.env;
  const stdout = io.stdout ?? ((line: string) => console.log(line));
  const stderr = io.stderr ?? ((line: string) => console.error(line));
  const connector = io.connector ?? ((url: string) => new pg.Client({ connectionString: url }));
  let client: SeedClient | null = null;
  let attemptedUrl: string | null = null;
  try {
    const { url: explicitUrl } = parseSeedArgs(argv);
    const databaseUrl = env.DATABASE_URL;
    attemptedUrl = explicitUrl ?? (databaseUrl !== undefined && databaseUrl !== '' ? databaseUrl : env.JB_DATABASE_URL ?? null);
    const resolved = resolveRemoteAwareUrl(explicitUrl, env, {
      holder: 'the seed',
      directReason: 'needs a direct DATABASE_URL',
    });
    attemptedUrl = resolved;
    client = connector(resolved);
    await client.connect();
    const { roles, sources } = await seedReferenceData(client);
    const { cities } = await seedGeoCities(client);
    stdout(`seeded ${roles} role(s), ${sources} source(s), ${cities} geonames city row(s)`);
    return 0;
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : String(error), attemptedUrl);
    stderr(message);
    return 1;
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        // closing a failed connection must not hide the real error or change the exit code
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSeed(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
