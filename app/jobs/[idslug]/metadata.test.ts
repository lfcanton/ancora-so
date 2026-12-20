import { describe, expect, test } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { jobMetaDescription } from '@/lib/job-page/seo';
import { getJob } from '@/lib/data';
import { toJobFacts } from '@/lib/job-page';
import { jobMetadata } from './metadata';

describe('job page metadata', () => {
  test('open job: title, fact description, canonical, index/follow and minimal Open Graph', () => {
    const metadata = jobMetadata({
      idslug: 'p1-senior-product-designer',
      now: FIXTURE_NOW,
    });
    const title = 'Senior Product Designer at Lumen Health · Job Board';
    expect(metadata.title).toBe(title);
    expect(metadata.alternates).toEqual({
      canonical: '/jobs/p1-senior-product-designer',
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });

    const description = metadata.description;
    expect(typeof description).toBe('string');
    expect(description).toContain('Senior Product Designer at Lumen Health in Berlin.');
    expect(description).toContain('Level: Senior');
    expect(description).toContain('Work mode: Hybrid');
    expect(description).toContain('Salary: €75k–90k / year');
    // No copied description and not the model summary.
    expect(description).not.toContain('booking and results flows');
    expect(description).not.toContain('Summary by Job Board');

    expect(metadata.openGraph).toMatchObject({
      title,
      description,
      type: 'website',
      url: '/jobs/p1-senior-product-designer',
    });
    expect(metadata.openGraph).not.toHaveProperty('images');
  });

  test('description is built from facts only, including unknown-safe sparse jobs', () => {
    const result = getJob('p17', { now: FIXTURE_NOW });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const facts = toJobFacts(result.data);
    const description = jobMetaDescription(facts);
    expect(description).toBe(
      'Packaging & Product Designer at Saltmarsh Foods in Milan. Employment: Full-time. Facts checked at the source on Job Board.',
    );
  });

  test('canonical uses the job title even when the requested slug is stale', () => {
    const metadata = jobMetadata({
      idslug: 'p11-old-title',
      now: FIXTURE_NOW,
    });
    expect(metadata.alternates).toEqual({
      canonical: '/jobs/p11-ui-designer-freelance-6-months',
    });
  });

  test('unknown id and malformed path return noindex not-found metadata', () => {
    for (const idslug of ['p-unknown-role', 'just-a-malformed', 'p404-missing']) {
      const metadata = jobMetadata({ idslug, now: FIXTURE_NOW });
      expect(metadata.title).toBe('Not found · Job Board');
      expect(metadata.robots).toEqual({ index: false });
    }
  });
});
