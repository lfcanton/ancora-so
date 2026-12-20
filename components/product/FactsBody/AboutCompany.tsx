import { Fragment } from 'react';
import { TextLink } from '../../primitives/TextLink';
import { FactList, type FactItem } from './FactList';
import { NOTE_CLASSES, SECTION_HEADING_CLASSES } from './format';
import type { FactsHeadingLevel, JobCompany } from './types';

export interface AboutCompanyProps {
  company: JobCompany;
  /** Current job id, so the "Also open here" links never repeat this role. */
  jobId?: string;
  headingLevel?: FactsHeadingLevel;
  className?: string;
}

function externalWebsite(website: string): string {
  const trimmed = website.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function glassdoorSearchUrl(companyName: string): string {
  return `https://www.glassdoor.com/Search/results.htm?keyword=${encodeURIComponent(
    companyName,
  )}`;
}

function present(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  return String(value).trim().length > 0;
}

/** Credit names only the Wikidata fields supplied (AC-K15, R15). */
export function wikidataCredit(company: JobCompany): string | null {
  const fields: string[] = [];
  if (present(company.founded)) fields.push('founded');
  if (present(company.headquarters)) fields.push('headquarters');
  if (present(company.size)) fields.push('size');
  if (fields.length === 0) return null;

  const capitalized = fields[0].charAt(0).toUpperCase() + fields[0].slice(1);
  let phrase: string;
  if (fields.length === 1) {
    phrase = capitalized;
  } else if (fields.length === 2) {
    phrase = `${capitalized} and ${fields[1]}`;
  } else {
    phrase = `${capitalized}, ${fields[1]} and ${fields[2]}`;
  }
  const sizePart =
    present(company.size) && present(company.sizeYear)
      ? `, size as of ${company.sizeYear}`
      : '';
  return `${phrase} from Wikidata (CC0)${sizePart}.`;
}

/**
 * "About {company}" (AC-K15, AC-K24): the company facts (Wikidata facts
 * credited only for the fields supplied), website and Glassdoor outward links,
 * and other open roles from the visible set only.
 */
export function AboutCompany({
  company,
  jobId,
  headingLevel = 'h1',
  className,
}: AboutCompanyProps) {
  const headingClass = SECTION_HEADING_CLASSES;
  const sizeText = company.size?.trim();
  const sizeLabel = sizeText
    ? /people$/i.test(sizeText)
      ? sizeText
      : `${sizeText} people`
    : null;

  const items: FactItem[] = [
    { label: 'Industry', value: company.industry },
    {
      label: 'Founded',
      value: present(company.founded) ? String(company.founded) : null,
    },
    { label: 'Headquarters', value: company.headquarters },
    { label: 'Size', value: sizeLabel },
    { label: 'Country', value: company.country },
    { label: 'Hiring system', value: company.hiringSystem },
  ];

  const website = company.website?.trim();
  const credit = wikidataCredit(company);
  const otherRolesKnown = company.otherRoles !== undefined;
  const otherRoles = (company.otherRoles ?? []).filter(
    (role) => role.id !== jobId,
  );

  return (
    <section data-about-company="" className={className}>
      {headingLevel === 'h1' ? (
        <h2 data-fsec="" className={headingClass}>
          About {company.name}
        </h2>
      ) : (
        <h3 data-fsec="" className={headingClass}>
          About {company.name}
        </h3>
      )}

      <FactList items={items} className="jb:mt-(--jb-stack-related)" />

      <p
        data-company-links=""
        className="jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary"
      >
        {website ? (
          <>
            <TextLink leaves rel="nofollow" href={externalWebsite(website)}>
              {website}
            </TextLink>
            {' · '}
          </>
        ) : null}
        <TextLink
          leaves
          rel="nofollow"
          href={glassdoorSearchUrl(company.name)}
          title={`Glassdoor search for ${company.name}`}
        >
          Reviews on Glassdoor
        </TextLink>
      </p>

      {credit ? (
        <p
          data-wikidata-credit=""
          className={['jb:m-[0px] jb:mt-(--jb-stack-related)', NOTE_CLASSES].join(' ')}
        >
          {credit}
        </p>
      ) : null}

      {otherRoles.length > 0 ? (
        <p
          data-other-roles=""
          className="jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary"
        >
          Also open here:{' '}
          {otherRoles.map((role, index) => (
            <Fragment key={role.id}>
              {index > 0 ? ', ' : null}
              <TextLink href={role.href ?? `#job-${role.id}`}>
                {role.title}
              </TextLink>
            </Fragment>
          ))}
        </p>
      ) : otherRolesKnown ? (
        <p
          data-other-roles="none"
          className={[
            'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-tertiary',
          ].join(' ')}
        >
          No other open design roles here right now.
        </p>
      ) : null}
    </section>
  );
}
