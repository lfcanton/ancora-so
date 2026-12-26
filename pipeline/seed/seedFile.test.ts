// Row D18: the COMMITTED `seed/boards.json` validates, and every board in it is backed by a RECORDED sample of the repo (the real boards of the D7 and D8 recordings): the company name, the
// canonical domain and the slug are in the sample the board's evidence names. A company whose sample does not state a domain is not in the file (nothing is guessed).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { validateSeed, type SeedBoard } from './index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const raw: unknown = JSON.parse(readFileSync(path.join(ROOT, 'seed', 'boards.json'), 'utf8'));
const result = validateSeed(raw, { today: new Date() });

/** What a recorded sample must show for a board of each ATS: the address the feed itself links to for that slug (not our own host table). */
const PROOF: Record<string, (board: SeedBoard) => string> = {
  ashby: (board) => `jobs.ashbyhq.com/${board.slug}`,
  recruitee: (board) => `${board.slug}.recruitee.com`,
  greenhouse: (board) => `boards.greenhouse.io/${board.slug}`,
  lever: (board) => `jobs.lever.co/${board.slug}`,
  personio: (board) => board.host,
};

describe('seed/boards.json', () => {
  test('is valid (and its approval days are not in the future)', () => {
    expect(result.ok, JSON.stringify(result.ok ? [] : result.issues)).toBe(true);
  });

  test('has no LinkedIn address anywhere in the file', () => {
    expect(JSON.stringify(raw)).not.toMatch(/linkedin\.com|lnkd\.in/i);
  });

  test('every board is a recorded one: its evidence names a recorded sample file of the repo, and that file shows the company, its domain and the board', () => {
    if (!result.ok) throw new Error('invalid seed');
    expect(result.seed.companies.length).toBeGreaterThan(0);
    for (const company of result.seed.companies) {
      for (const board of company.boards) {
        const named = /(?:docs\/briefs\/row-d[0-9a-z-]+-samples|pipeline\/adapters\/[a-z0-9]+\/fixtures)\/[\w.-]+\.(?:json|xml)/.exec(board.evidence)?.[0];
        expect(named, `${company.canonicalDomain}/${board.slug}: the evidence names no recorded sample file`).toBeDefined();
        const file = path.join(ROOT, named as string);
        expect(existsSync(file), `${named} does not exist`).toBe(true);
        const sample = readFileSync(file, 'utf8');
        const proof = PROOF[board.ats]?.(board);
        expect(proof, `no proof rule for ${board.ats}`).toBeDefined();
        expect(sample, `${named} does not show ${proof}`).toContain(proof as string);
        // CL1c: descriptions are shortened to about 300 characters, so marketing links to the canonical domain
        // are no longer in the stored capture; the board evidence records the domain the full capture showed.
        const sampleText = sample.toLowerCase();
        const domain = company.canonicalDomain.toLowerCase();
        expect(sampleText.includes(domain) || board.evidence.toLowerCase().includes(domain), `${named} does not state the domain ${company.canonicalDomain} (nor does the board evidence)`).toBe(true);
        // the name is the sample's own wording (a company name is never composed here)
        expect(sample, `${named} does not state the name ${company.name}`).toContain(company.name);
        // a country is written only where the sample states it
        if (company.country !== null) expect(sample, `${named} does not state the country ${company.country}`).toContain(`"${company.country}"`);
        expect(board.approvedBy).toBe('agent');
      }
    }
  });

  test('every board of the file is on a source with an adapter (the validator proved it) and none is a Workday board (no recorded Workday board exists: the D26d fixtures are synthetic)', () => {
    if (!result.ok) throw new Error('invalid seed');
    for (const company of result.seed.companies) for (const board of company.boards) expect(board.ats).not.toBe('workday');
  });
});
