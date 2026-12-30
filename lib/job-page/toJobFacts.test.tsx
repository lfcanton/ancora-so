// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { FactsBody } from '@/components/product/FactsBody';
import {
  getJob,
  type DataResult,
  type JobPayload,
} from '@/lib/data';
import {
  FIXTURE_CLOSED_ID,
  FIXTURE_NOW,
  FIXTURE_SOURCE,
} from '@/lib/data/fixture';
import { TAXONOMY } from '@/lib/taxonomy';
import { withFieldStatus } from '@/tests/fixtures/taxonomy';
import { closedJobField, toClosedJobFacts, toJobFacts } from './toJobFacts';
import { allRolesHrefForField } from './slug';
import { jobMetaDescription, jobMetaTitle } from './seo';

afterEach(() => {
  cleanup();
});

function okPayload(result: DataResult<JobPayload>): JobPayload {
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error(`got ${result.status}`);
  return result.data;
}

describe('toJobFacts', () => {
  test('open job with all fields maps every fact, header, summary and company block', () => {
    const payload = okPayload(getJob('p1', { now: FIXTURE_NOW }));
    const facts = toJobFacts(payload);

    expect(facts.id).toBe('p1');
    expect(facts.title).toBe('Senior Product Designer');
    expect(facts.closed).toBeUndefined();
    expect(facts.allowSummary).toBe(true);
    expect(facts.summary).toEqual({
      text: "Design the patient app's booking and results flows with a PM and four engineers.",
      confident: true,
    });
    expect(facts.focusTags).toEqual(['Mobile', 'Health', 'B2C']);

    expect(facts.basics).toEqual({
      level: 'Senior',
      workMode: 'hybrid',
      remoteFrom: null,
      remoteCountries: [],
      placeCountries: [],
      salary: '€75k–90k / year',
      posted: 'Dec 18',
      firstSeen: 'Dec 18',
    });
    expect(facts.fromPosting).toEqual({
      keySkills: [
        'Workshop facilitation',
        'Data-informed design',
        'Interaction design',
        'Prototyping',
      ],
      experience: { min: 5, max: null },
      reportsTo: 'Head of Design',
      portfolio: 'Portfolio required',
      interviews: '4 stages, including a take-home task',
      equity: 'Equity offered',
      applyBy: null,
      languages: ['English', 'German'],
      visa: null,
      relocation: 'No relocation',
      workingHours: null,
      tools: ['Framer', 'Jira'],
      employment: 'Full-time',
      team: 'Patient app',
    });

    expect(facts.company).toEqual({
      name: 'Lumen Health',
      logo: null,
      website: 'lumenhealth.example',
      industry: 'Health',
      founded: 2016,
      headquarters: 'Berlin',
      size: '201–500',
      sizeYear: 2025,
      country: 'Germany',
      hiringSystem: 'Greenhouse',
    });
    expect(facts.company.otherRoles).toBeUndefined();

    expect(facts.locations).toEqual([
      { city: 'Berlin', country: 'DE', region: 'Europe' },
    ]);
    expect(facts.receipt.checkedAgeMinutes).toBeNull();
    expect(facts.receipt.checkedFallback).toBe('Dec 20, 10:48 UTC');
    const serialised = JSON.stringify(facts);
    expect(serialised).not.toContain('apply_url');
    expect(serialised).not.toContain('loc_key');
    expect(serialised).not.toContain('careers.lumenhealth');
  });

  test('first seen differs from posted: absolute date with a UTC label, never relative', () => {
    const payload = okPayload(getJob('p24', { now: FIXTURE_NOW }));
    const facts = toJobFacts(payload);
    expect(facts.basics?.posted).toBe('Oct 17');
    expect(facts.basics?.firstSeen).toMatch(/^Oct 2[0-9], 2026 UTC$/);
    expect(facts.basics?.firstSeen).not.toMatch(/ago|in \d+/);
  });

  test('apply by is absolute with a UTC label when present', () => {
    const payload = okPayload(getJob('p2', { now: FIXTURE_NOW }));
    const facts = toJobFacts(payload);
    expect(facts.fromPosting?.applyBy).toBe('Jan 1, 2027 UTC');
    expect(facts.fromPosting?.applyBy).not.toMatch(/in \d+ days|ago/);
  });

  test('summary is hidden unless both allow_summary and confidence permit it', () => {
    const payload = okPayload(getJob('p1', { now: FIXTURE_NOW }));
    const notAllowed = toJobFacts({
      ...payload,
      job: { ...payload.job, allow_summary: false },
    });
    expect(notAllowed.allowSummary).toBe(false);
    expect(notAllowed.summary).toBeNull();

    const notConfident = toJobFacts({
      ...payload,
      job: { ...payload.job, summary_confident: false },
    });
    expect(notConfident.summary).toBeNull();
  });

  test('open job with no facts keeps unknowns null/empty and renders "Not stated" without false company claims', () => {
    const payload = okPayload(getJob('p1', { now: FIXTURE_NOW }));
    const sparse: JobPayload = {
      job: {
        ...payload.job,
        level: null,
        work_mode: null,
        remote_from: null,
        salary: null,
        posted_at: null,
        employment: null,
        department: null,
        experience: null,
        languages: null,
        visa: null,
        relocation: null,
        tools: null,
        remote_hours: null,
        summary: null,
        summary_confident: false,
        focus_tags: null,
        key_skills: null,
        reports_to: null,
        portfolio: null,
        interview_process: null,
        equity: null,
        apply_by: null,
      },
      company: null,
      receipt: payload.receipt,
    };
    const facts = toJobFacts(sparse);
    expect(facts.company.name).toBe('Not stated');
    expect(facts.company.otherRoles).toBeUndefined();
    expect(facts.focusTags).toEqual([]);
    expect(facts.summary).toBeNull();
    expect(facts.basics?.salary).toBeNull();
    expect(facts.fromPosting?.experience).toBeNull();

    const { container } = render(<FactsBody job={facts} />);
    const values = Array.from(container.querySelectorAll('dd'));
    expect(values.length).toBeGreaterThan(10);
    for (const value of values) {
      expect((value.textContent ?? '').trim().length).toBeGreaterThan(0);
    }
    expect(container.querySelectorAll('[data-not-stated]').length).toBeGreaterThan(10);
    expect(container.textContent).not.toContain(
      'No other open design roles here right now.',
    );
  });

  test('multi-location job keeps original order and yields one /out link per location', () => {
    const payload = okPayload(getJob('p22', { now: FIXTURE_NOW }));
    const facts = toJobFacts(payload);
    expect(facts.locations.map((location) => location.city)).toEqual([
      'Oslo',
      'Stockholm',
      'Copenhagen',
    ]);
    render(<FactsBody job={facts} />);
    const outLinks = screen
      .getAllByRole('link')
      .filter((link) => (link.getAttribute('href') ?? '').startsWith('/out/'));
    expect(outLinks).toHaveLength(facts.locations.length);
    expect(outLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/out/p22?loc=0',
      '/out/p22?loc=1',
      '/out/p22?loc=2',
    ]);
    expect(
      within(document.body).getByRole('link', {
        name: 'Open posting · Oslo',
      }),
    ).toBeTruthy();
  });

  test('a job of a later field is still returned ok by getJob and maps normally', () => {
    const laterTaxonomy = withFieldStatus(TAXONOMY, 'design', 'later');
    const result = getJob('p1', {
      now: FIXTURE_NOW,
      source: FIXTURE_SOURCE,
      taxonomy: laterTaxonomy,
    });
    expect(result.status).toBe('ok');
    const facts = toJobFacts(okPayload(result));
    expect(facts.title).toBe('Senior Product Designer');
    expect(facts.company.name).toBe('Lumen Health');
    expect(facts.locations).toHaveLength(1);
  });

  test('closed result maps the tombstone, closed date and up to 4 open similar roles', () => {
    const result = getJob(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('closed');
    if (result.status !== 'closed') return;
    const facts = toClosedJobFacts(result);
    expect(facts.id).toBe(FIXTURE_CLOSED_ID);
    expect(facts.title).toBe('Senior Product Designer, Checkout');
    expect(facts.company.name).toBe('Pantry & Co');
    expect(facts.closed?.closedOn).toBe('Dec 17');
    expect(facts.closed?.similarRoles?.length).toBeLessThanOrEqual(4);
    expect(facts.closed?.similarRoles?.length).toBeGreaterThan(0);
    for (const role of facts.closed?.similarRoles ?? []) {
      expect(role.id).not.toBe(FIXTURE_CLOSED_ID);
      expect(role.id).not.toBe('p18');
      expect(role.href.startsWith('/jobs/')).toBe(true);
      expect(role.company.length).toBeGreaterThan(0);
    }
    expect(closedJobField(result)).toBe('design');
    expect(
      allRolesHrefForField(closedJobField(result)),
    ).toBe('/');

    const { container } = render(
      <FactsBody job={facts} allRolesHref="/" />,
    );
    expect(
      container.querySelector('[data-receipt="closed"]')?.textContent,
    ).toBe('Closed on Dec 17 · no longer at Pantry & Co');
    expect(container.querySelectorAll('[data-closed-similar] [data-row]').length)
      .toBe(facts.closed?.similarRoles?.length);
    expect(container.querySelector('a[href^="/out/"]')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Report as closed' }),
    ).toBeNull();
    expect(screen.getByRole('link', { name: 'see all roles' }).getAttribute('href'))
      .toBe('/');
  });

  test('a closed result with more than 4 similar ids is capped at 4', () => {
    const result = getJob(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('closed');
    if (result.status !== 'closed') return;
    const base = result.similar_roles?.[0];
    expect(base).toBeDefined();
    if (!base) return;
    const many = Array.from({ length: 6 }, (_, index) => ({
      ...base,
      id: `p-similar-${index}`,
      card_id: `card-similar-${index}`,
    }));
    const facts = toClosedJobFacts({ ...result, similar_roles: many });
    expect(facts.closed?.similarRoles).toHaveLength(4);
  });

  test('a remote-only posting maps remote_countries, shows the new place text and links Apply without loc', () => {
    const p31 = toJobFacts(okPayload(getJob('p31', { now: FIXTURE_NOW })));
    expect(p31.locations).toEqual([]);
    expect(p31.basics?.workMode).toBe('remote');
    expect(p31.basics?.remoteCountries).toEqual(['DE', 'FR']);
    const { container } = render(<FactsBody job={p31} />);
    expect(screen.getByText('Lumen Health · Remote · Germany, France')).toBeTruthy();
    const apply = screen.getByRole('link', { name: 'Open posting' });
    expect(apply.getAttribute('href')).toBe('/out/p31');
    expect(container.querySelector('[data-also]')).toBeNull();
    expect(JSON.stringify(p31)).not.toContain('apply_url');
    expect(JSON.stringify(p31)).not.toContain('loc_key');

    const p32 = toJobFacts(okPayload(getJob('p32', { now: FIXTURE_NOW })));
    expect(p32.basics?.remoteCountries).toEqual([]);
    expect(p32.basics?.remoteFrom).toBe('Europe');
    render(<FactsBody job={p32} />);
    expect(screen.getByText('Quillstack · Remote · Europe')).toBeTruthy();
  });

  test('a country-only posting maps place_countries, shows the country names and links Apply without loc', () => {
    const payload = okPayload(getJob('p1', { now: FIXTURE_NOW }));
    const countryOnly = toJobFacts({
      ...payload,
      job: {
        ...payload.job,
        locations: [],
        work_mode: 'hybrid',
        remote_from: null,
        remote_countries: [],
        place_countries: ['PL'],
      },
    });
    expect(countryOnly.locations).toEqual([]);
    expect(countryOnly.basics?.placeCountries).toEqual(['PL']);
    expect(countryOnly.basics?.workMode).toBe('hybrid');
    const { container } = render(<FactsBody job={countryOnly} />);
    expect(screen.getByText('Lumen Health · Poland')).toBeTruthy();
    const apply = screen.getByRole('link', { name: 'Open posting' });
    expect(apply.getAttribute('href')).toBe('/out/p1');
    expect(container.querySelector('[data-also]')).toBeNull();
    expect(container.querySelector('[data-fsub]')?.textContent).not.toContain('Remote');

    const multi = toJobFacts({
      ...payload,
      job: {
        ...payload.job,
        locations: [],
        work_mode: null,
        remote_from: null,
        remote_countries: [],
        place_countries: ['CA', 'US'],
      },
    });
    render(<FactsBody job={multi} />);
    expect(screen.getByText('Lumen Health · Canada, United States')).toBeTruthy();
  });

  test('missing company drops "at …" from the tab title and description (W4a-6)', () => {
    const payload = okPayload(getJob('p1', { now: FIXTURE_NOW }));
    const facts = toJobFacts({ ...payload, company: null });
    expect(facts.company.name).toBe('Not stated');
    expect(jobMetaTitle(facts)).toBe('Senior Product Designer · ancora');
    expect(jobMetaDescription(facts)).toContain(
      'Senior Product Designer in Berlin.',
    );
    expect(jobMetaDescription(facts)).not.toContain('at Not stated');
    expect(jobMetaTitle(toJobFacts(payload))).toBe(
      'Senior Product Designer at Lumen Health · ancora',
    );
  });
});
