#!/usr/bin/env node
// Builds pipeline/fields/places/cities.tsv from GeoNames cities15000 (CC BY 4.0, D10g).
// Rerunnable: one polite HTTPS request per run (no new dependency), system `unzip -p`,
// deterministic output (NFC, rows sorted by geonameId ascending).
//
//   node scripts/build-places.mjs                 fetch cities15000.zip and rebuild the TSV
//   node scripts/build-places.mjs --raw <file>    rebuild from a local cities15000.txt (offline)
//
// The raw extracted cities15000.txt is also kept in the OS temp directory for audit.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldPlaceName } from '../pipeline/fields/places/fold.ts';
import { CITIES_HEADER } from '../pipeline/fields/places/parse.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'pipeline/fields/places/cities.tsv');
const SOURCE_URL = 'https://download.geonames.org/export/dump/cities15000.zip';
const USER_AGENT = 'ancora/1.0';
const LARGE_CITY_POPULATION = 100_000;
// The brief's starting decision was 12 / 4, but the current GeoNames file lists
// English exonyms as `name` and orders alternates alphabetically, so 12 drops
// München, Wien, København, Seville, Frankfurt and New York (see row D10g).
// Raised the large-city cap to 30: still 3.02 MB, under the 4 MB target.
const ALT_CAP_LARGE = 30;
const ALT_CAP_SMALL = 4;
const TARGET_BYTES = 4 * 1024 * 1024;

const rawIndex = process.argv.indexOf('--raw');
const localRaw = rawIndex > -1 ? process.argv[rawIndex + 1] : null;

const tmpDir = path.join(os.tmpdir(), 'ancora-places-build');
mkdirSync(tmpDir, { recursive: true });

async function downloadRaw() {
  const response = await fetch(SOURCE_URL, { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const zipPath = path.join(tmpDir, 'cities15000.zip');
  writeFileSync(zipPath, zip);
  return execFileSync('unzip', ['-p', zipPath, 'cities15000.txt'], { maxBuffer: 256 * 1024 * 1024 });
}

const rawBuffer = localRaw ? readFileSync(localRaw) : await downloadRaw();
const rawTxtPath = path.join(tmpDir, 'cities15000.txt');
writeFileSync(rawTxtPath, rawBuffer);

const sha256 = createHash('sha256').update(rawBuffer).digest('hex');
const rawText = rawBuffer.toString('utf8').replace(/^\ufeff/, '');
const downloadDate = new Date().toISOString().slice(0, 10);

// A Latin string after folding: only ASCII letters, digits and spaces survive foldPlaceName.
const FOLDED_LATIN = /^[a-z0-9 ]+$/;

const rows = [];
let rawLines = 0;
for (const line of rawText.split('\n')) {
  if (line === '') continue;
  rawLines += 1;
  const cols = line.split('\t');
  if (cols.length !== 19) throw new Error(`raw cities15000 line ${rawLines}: expected 19 columns, got ${cols.length}`);
  const [rawId, rawName, rawAscii, alternates, , , , , rawCountry, , rawAdmin1, , , , rawPopulation, , , rawTimezone] = cols;
  const geonameId = Number(rawId);
  const population = Number(rawPopulation || '0');
  if (!Number.isSafeInteger(geonameId) || geonameId <= 0) throw new Error(`raw line ${rawLines}: bad geonameId ${rawId}`);
  if (!Number.isSafeInteger(population) || population < 0) throw new Error(`raw line ${rawLines}: bad population ${rawPopulation}`);
  const name = rawName.normalize('NFC');
  const asciiName = rawAscii.normalize('NFC');
  const countryCode = rawCountry;
  const admin1Code = rawAdmin1;
  const timezone = rawTimezone;
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error(`raw line ${rawLines}: bad country code ${countryCode}`);
  for (const value of [name, asciiName, admin1Code, timezone]) {
    if (/[\t\r\n|]/.test(value)) throw new Error(`raw line ${rawLines}: control or delimiter character`);
  }

  const foldedName = foldPlaceName(name);
  const foldedAscii = foldPlaceName(asciiName);
  const seenFolded = new Set([foldedName, foldedAscii]);
  const cap = population >= LARGE_CITY_POPULATION ? ALT_CAP_LARGE : ALT_CAP_SMALL;
  const alt = [];
  for (const rawAlt of alternates.split(',')) {
    if (rawAlt === '') continue;
    const alternate = rawAlt.normalize('NFC');
    if (/[\t\r\n|]/.test(alternate)) continue;
    const folded = foldPlaceName(alternate);
    if (folded === '' || !FOLDED_LATIN.test(folded)) continue;
    if (seenFolded.has(folded)) continue;
    seenFolded.add(folded);
    alt.push(alternate);
    if (alt.length === cap) break;
  }

  rows.push({ geonameId, name, asciiName, countryCode, admin1Code, population, timezone, alt });
}

rows.sort((a, b) => a.geonameId - b.geonameId);

const header = [
  `# source: ${SOURCE_URL}`,
  `# downloaded: ${downloadDate}`,
  '# licence: GeoNames cities15000, CC BY 4.0, https://www.geonames.org',
  `# rows: ${rows.length}`,
  `# sha256: ${sha256} (raw cities15000.txt)`,
  CITIES_HEADER,
].join('\n');

const body = rows
  .map((row) =>
    [
      row.geonameId,
      row.name,
      row.asciiName,
      row.countryCode,
      row.admin1Code,
      row.population,
      row.timezone,
      row.alt.join('|'),
    ].join('\t'),
  )
  .join('\n');

const content = `${header}\n${body}\n`;
writeFileSync(OUTPUT, content, 'utf8');

const bytes = Buffer.byteLength(content, 'utf8');
const altTotal = rows.reduce((sum, row) => sum + row.alt.length, 0);
const altMax = rows.reduce((max, row) => Math.max(max, row.alt.length), 0);
const withAlt = rows.filter((row) => row.alt.length > 0).length;
const large = rows.filter((row) => row.population >= LARGE_CITY_POPULATION).length;
console.log(
  `cities.tsv: ${rows.length} rows (${large} >= 100k), ${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} bytes, target <= ${TARGET_BYTES / (1024 * 1024)} MB), alt names ${altTotal} (${withAlt} cities with >=1, max ${altMax}; caps ${ALT_CAP_LARGE}/${ALT_CAP_SMALL}), sha256 ${sha256.slice(0, 12)}`,
);
if (bytes > TARGET_BYTES) {
  console.error(`WARNING: ${bytes} bytes exceeds the 4 MB target; lower ALT_CAP_LARGE/ALT_CAP_SMALL and rebuild.`);
  process.exitCode = 1;
}
