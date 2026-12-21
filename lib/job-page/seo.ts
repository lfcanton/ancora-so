/**
 * Pure metadata and breadcrumb helpers for the job facts page (W4a).
 * Title and description come from the extracted facts only: no copied
 * description and no model summary. The only structured data is the
 * BreadcrumbList matching the visible trail (no JobPosting in R1).
 */
import type { JobFacts } from '../../components/product/FactsBody';
import { PRODUCT_NAME } from '../brand';
import { absoluteUrl } from '../site';
import { workModeLabel } from './format';

function knownCompanyName(company: JobFacts['company']): string | null {
  const name = company.name?.trim() ?? '';
  if (name === '' || name === 'Not stated') return null;
  return name;
}

export function jobMetaTitle(
  job: Pick<JobFacts, 'title' | 'company'>,
): string {
  const company = knownCompanyName(job.company);
  return company
    ? `${job.title} at ${company} · ${PRODUCT_NAME}`
    : `${job.title} · ${PRODUCT_NAME}`;
}

export function jobMetaDescription(job: JobFacts): string {
  const cities = job.locations
    .map((location) => location.city.trim())
    .filter(Boolean);
  const company = knownCompanyName(job.company);
  const firstSentence = `${job.title}${company ? ` at ${company}` : ''}${
    cities.length > 0 ? ` in ${cities.join(', ')}` : ''
  }.`;

  const facts: string[] = [];
  if (job.basics?.level?.trim()) facts.push(`Level: ${job.basics.level.trim()}`);
  const mode = workModeLabel(job.basics?.workMode);
  if (mode) {
    const remoteFrom =
      job.basics?.workMode === 'remote' && job.basics.remoteFrom?.trim()
        ? ` (${job.basics.remoteFrom.trim()})`
        : '';
    facts.push(`Work mode: ${mode}${remoteFrom}`);
  }
  if (job.basics?.salary?.trim()) facts.push(`Salary: ${job.basics.salary.trim()}`);
  if (job.fromPosting?.employment?.trim()) {
    facts.push(`Employment: ${job.fromPosting.employment.trim()}`);
  }

  const secondSentence = facts.length > 0 ? ` ${facts.join(' · ')}.` : '';
  return `${firstSentence}${secondSentence} Facts checked at the source on ${PRODUCT_NAME}.`;
}

export interface BreadcrumbJsonLd {
  '@context': 'https://schema.org';
  '@type': 'BreadcrumbList';
  itemListElement: Array<{
    '@type': 'ListItem';
    position: number;
    name: string;
    item: string;
  }>;
}

export function breadcrumbJsonLd({
  title,
  allRolesHref,
  canonicalPath,
}: {
  title: string;
  allRolesHref: string;
  canonicalPath: string;
}): BreadcrumbJsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Roles',
        item: absoluteUrl(allRolesHref),
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: title,
        item: absoluteUrl(canonicalPath),
      },
    ],
  };
}
