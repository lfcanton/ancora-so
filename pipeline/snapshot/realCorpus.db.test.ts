// Row D14a, part E: the REAL corpus of D10c (about 940 normalised postings of the five ATS: the full recorded feeds plus the title-and-location pairs) swept with the real rules and
// the real place index, activated and built into a generation. A MEASUREMENT of what the mapping loses on real, classified postings (principle 1: counted, never hidden), not a
// precision or recall claim: the share held out for want of a representable location is the number the Lead needs for the follow-up row W14.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seedGeoCities } from '../../db/seedGeo.ts';
import { classifyFields } from '../fields/classify.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { insertPosting } from '../rollout/testing/db.ts';
import { realNormalizedPostings } from '../rollout/testing/realPostings.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { createMemoryStore } from './store.ts';
import { createSnapshotRig, type SnapshotRig } from './testing/rig.ts';
import { loadSource } from './testing/source.ts';

const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
  await rig.reset();
  await rig.session.query('TRUNCATE geo_cities');
  await seedGeoCities(rig.session);
  for (const [index, ats] of ATS.entries()) {
    await rig.addCompany(index + 1);
    await rig.addBoard(index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
  }
  const posts = realNormalizedPostings();
  for (const [index, post] of posts.entries()) await insertPosting(rig.session, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
  await sweepVersion(rig.session, { version: RULES_VERSION, places: loadPlaceIndex(), mapper: rulesMapper });
  await rig.setActive(RULES_VERSION);
}, 180_000);
afterAll(async () => {
  await rig?.close();
});

describe('the real corpus through the snapshot builder', () => {
  test('what is classified, visible, published and held out, per ATS and why', async () => {
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const source = await loadSource(store, report.g); // hash-checked, every blob through the strict schemas
    const classified = (await rig.rows(`SELECT count(*)::int AS n FROM classifications WHERE version = $1 AND status = 'classified'`, [RULES_VERSION]))[0]?.n as number;
    const withoutCity = (await rig.rows(`SELECT count(*)::int AS n FROM visible_postings WHERE city_ids IS NULL`))[0]?.n as number;
    const remoteInView = (await rig.rows(`SELECT count(*)::int AS n FROM visible_postings WHERE work_mode = 'remote'`))[0]?.n as number;
    const noCountry = (await rig.rows(`SELECT count(*)::int AS n FROM visible_postings WHERE countries IS NULL`))[0]?.n as number;
    const wider = (await rig.rows(`SELECT count(*)::int AS total, count(*) FILTER (WHERE city_ids IS NULL)::int AS no_city, count(*) FILTER (WHERE work_mode = 'remote')::int AS remote, count(*) FILTER (WHERE work_mode = 'remote' AND city_ids IS NULL)::int AS remote_no_city, count(*) FILTER (WHERE countries IS NOT NULL AND city_ids IS NULL)::int AS country_only FROM classifications WHERE version = $1`, [RULES_VERSION]))[0];
    // Whatever the role: how many of the ~940 REAL postings would have no representable location (no resolved city) under the rules' own field output (a proxy: only the 25 in-scope are visible).
    const places = loadPlaceIndex();
    const fields = realNormalizedPostings().map((post) => classifyFields({ titleRaw: post.normalized.titleRaw, locationRaw: post.normalized.locationRaw, locationsRaw: post.normalized.locationsRaw, workplaceRaw: post.normalized.workplaceRaw, employmentTypeRaw: post.normalized.employmentTypeRaw, salary: post.normalized.salary }, places));
    const anyRole = {
      postings: fields.length,
      noCity: fields.filter((f) => f.cityIds.length === 0).length,
      countryOnly: fields.filter((f) => f.cityIds.length === 0 && f.countries.length > 0).length,
      remote: fields.filter((f) => f.workMode?.value === 'remote').length,
      remoteNoCity: fields.filter((f) => f.workMode?.value === 'remote' && f.cityIds.length === 0).length,
      noLocationAtAll: fields.filter((f) => f.cityIds.length === 0 && f.countries.length === 0).length,
    };
    const measurement = {
      anyRole,
      classifiedOrPending: wider,
      postingsInCorpus: (await rig.rows(`SELECT count(*)::int AS n FROM postings`))[0]?.n,
      classified,
      viewRows: report.viewRows,
      published: report.postings,
      heldOut: report.heldOut,
      heldOutShare: report.viewRows === 0 ? 0 : Number(((report.viewRows - report.postings) / report.viewRows).toFixed(3)),
      viewWithoutCity: withoutCity,
      viewWithoutCountry: noCountry,
      viewRemote: remoteInView,
      perSource: report.perSource,
      cards: report.cards,
      dropped: report.dropped,
      mapped: report.mapped,
      unknownCounts: report.unknownCounts,
      bytesPerFile: Object.fromEntries(Object.entries(report.files).map(([path, file]) => [path, file.bytes])),
      detailBytes: report.bytesWritten - Object.values(report.files).reduce((sum, file) => sum + file.bytes, 0),
      bytesPerPosting: report.postings === 0 ? 0 : Math.round(report.bytesWritten / report.postings),
      writes: report.writes,
      levels: source.results.rows.map((row) => row.level ?? 'Not stated').reduce<Record<string, number>>((out, key) => ({ ...out, [key]: (out[key] ?? 0) + 1 }), {}),
      workModes: source.results.rows.map((row) => row.work_mode ?? 'none').reduce<Record<string, number>>((out, key) => ({ ...out, [key]: (out[key] ?? 0) + 1 }), {}),
      withSalary: source.results.rows.filter((row) => row.salary !== null).length,
      countries: source.results.facets.countries.filter((option) => option.count > 0).map((option) => `${option.value}:${option.count}`),
      regions: source.results.facets.regions.filter((option) => option.count > 0).map((option) => `${option.value}:${option.count}`),
      remoteFrom: source.results.facets.remoteFrom.map((option) => `${option.value}:${option.count}`),
      statements: report.statements,
    };
    record(`REAL CORPUS GENERATION ${JSON.stringify(measurement)}`);
    expect(report.viewRows).toBeGreaterThan(0);
    // D14c, measured: the 25 real in-scope postings of the view all have a resolved city, so `noLocation` was 0 before the rule "a remote role with no city is published" and is 0 after,
    // with 25 published and none of them without a location. (The proxy `anyRole` above, over all 939 real postings of every role, has 64 with no city and 10 of them remote: those
    // are not in the view (only the 25 in-scope postings are): if they were, the 10 remote ones would be candidates for publication and the other 54 would stay held.)
    expect(report.heldOut.noLocation).toBe(0);
    expect(withoutCity).toBe(0);
    expect(source.results.rows.filter((row) => row.locations.length === 0)).toHaveLength(0);
    expect(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0)).toBe(report.viewRows);
    expect(source.results.rows).toHaveLength(report.postings);
    expect(JSON.stringify(report)).not.toMatch(/https?:/);
  }, 120_000);
});
