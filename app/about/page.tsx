import type { Metadata } from 'next';
import NextLink from 'next/link';
import { AppShell } from '@/components/product/AppShell';
import { SiteFooter } from '@/components/product/SiteFooter';
import { SiteHeader } from '@/components/product/SiteHeader';
import { Line } from '@/components/primitives/Line';
import { Page } from '@/components/primitives/Page';
import { Section } from '@/components/primitives/Section';
import { TextLink } from '@/components/primitives/TextLink';
import { PRODUCT_NAME } from '@/lib/brand';
import {
  RECHECK_DAILY_LIMIT,
  SUGGEST_DAILY_LIMIT,
} from '@/lib/requests/rateLimit';
import {
  CONTACT_EMAIL,
  CONTROLLER_DETAILS,
  CONTROLLER_DETAILS_MISSING_LINE,
  DATA_IS_SAMPLE,
  absoluteUrl,
  type ControllerDetails,
} from '@/lib/site';

export const ABOUT_TITLE = `About · ${PRODUCT_NAME}`;
export const ABOUT_DESCRIPTION = `How ${PRODUCT_NAME} works: where the roles come from, how we check them, what we do not do and how we handle your data.`;
export const ABOUT_CANONICAL = '/about';
export const PRIVACY_DRAFT_LINE = 'This notice is a draft pending legal review.';
export const SAMPLE_DATA_SENTENCE = `${PRODUCT_NAME} is in development, and the roles shown today are sample data.`;

export function aboutMetadata(): Metadata {
  const canonical = absoluteUrl(ABOUT_CANONICAL);
  return {
    title: ABOUT_TITLE,
    description: ABOUT_DESCRIPTION,
    alternates: { canonical },
    robots: { index: true, follow: true },
    openGraph: {
      title: ABOUT_TITLE,
      description: ABOUT_DESCRIPTION,
      type: 'website',
      url: canonical,
    },
  };
}

export const metadata: Metadata = aboutMetadata();

const H2_CLASS = 'jb:m-[0px] jb:text-section jb:font-medium jb:text-text-primary';
const H3_CLASS = 'jb:m-[0px] jb:text-ui jb:font-medium jb:text-text-primary';
const P_CLASS = 'jb:m-[0px]';
const STACK = 'jb:flex jb:flex-col jb:gap-(--jb-stack-related)';
const SECTION = 'jb:flex jb:flex-col jb:gap-(--jb-stack-block)';
const LIST = 'jb:m-[0px] jb:flex jb:list-disc jb:flex-col jb:gap-(--jb-stack-related) jb:pl-24';
const SUB = 'jb:flex jb:flex-col jb:gap-(--jb-stack-related)';

export interface AboutPageProps {
  /** Test seam; defaults to `DATA_IS_SAMPLE` in lib/site.ts. */
  dataIsSample?: boolean;
  /** Test seam; defaults to `CONTROLLER_DETAILS` in lib/site.ts. */
  controllerDetails?: ControllerDetails | null;
}

/**
 * About page (row W9, AC-B1, AC-B2, spec §4.4): static server render, one
 * h1, headings in order, prose built from existing primitives and tokens.
 */
export function AboutPage({
  dataIsSample = DATA_IS_SAMPLE,
  controllerDetails = CONTROLLER_DETAILS,
}: AboutPageProps = {}) {
  return (
    <AppShell
      header={<SiteHeader current={null} />}
      footer={<SiteFooter LinkComponent={NextLink} current="about" />}
    >
      <Page width="reading" aria-label="About">
        <div
          data-about-page=""
          className={`${STACK} jb:gap-(--jb-stack-section)`}
        >
          <Section
            level="page"
            title={`About ${PRODUCT_NAME}`}
            description={`${PRODUCT_NAME} is a free job search for product design and UX roles, worldwide with a Europe focus. We show extracted facts and link you to the original posting.`}
          />

          {dataIsSample ? (
            <Line
              tone="notice"
              wraps
              data-about-sample=""
              className={P_CLASS}
            >
              {SAMPLE_DATA_SENTENCE}
            </Line>
          ) : null}

          <section aria-labelledby="about-how-it-works" className={SECTION}>
            <h2 id="about-how-it-works" className={H2_CLASS}>
              How it works
            </h2>
            <div className={SUB} data-about-sources="">
              <h3 className={H3_CLASS}>Sources</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                {PRODUCT_NAME} is built to read only the public job feeds that
                companies publish through their applicant tracking systems, to
                respect each site&rsquo;s robots.txt and to fetch at polite
                rates. This is not running yet. We never use LinkedIn, ever. We
                show extracted facts and link out to the original posting; we do
                not copy descriptions.
              </p>
            </div>
            <div className={SUB} data-about-checked="">
              <h3 className={H3_CLASS}>What &ldquo;checked&rdquo; means</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                A check is the time of the last healthy fetch of the
                company&rsquo;s board. A posting we have not been able to check
                in the last 8 hours is hidden from the list, and its page says
                &ldquo;We can&#x27;t confirm this role is still open&rdquo;.
                Confirmed closures are removed: their page returns HTTP 410.
              </p>
            </div>
            <div className={SUB} data-about-cadence="">
              <h3 className={H3_CLASS}>Check cadence</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                Boards will be checked on their own cadence, which the{' '}
                <TextLink href="/companies">Companies page</TextLink> shows
                once the pipeline is live.
              </p>
            </div>
          </section>

          <section aria-labelledby="about-exclusions" className={SECTION}>
            <h2 id="about-exclusions" className={H2_CLASS}>
              What we don&rsquo;t do
            </h2>
            <ul data-about-exclusions="" className={`${LIST} jb:text-ui jb:text-text-primary`}>
              <li>No LinkedIn, ever.</li>
              <li>
                No copied descriptions: we show extracted facts and link to the
                original posting.
              </li>
              <li>No scraping behind logins.</li>
              <li>No accounts.</li>
              <li>No ads.</li>
            </ul>
          </section>

          <section aria-labelledby="about-credits" className={SECTION}>
            <h2 id="about-credits" className={H2_CLASS}>
              Data credits
            </h2>
            <p
              data-about-credits-note=""
              className={`${P_CLASS} jb:text-ui jb:text-text-primary`}
            >
              {PRODUCT_NAME} is built to use GeoNames place names (CC BY 4.0) and
              Wikidata company facts (CC0).{' '}
              {dataIsSample
                ? 'Neither is in use yet: the companies and roles shown today are sample data.'
                : 'Neither is in use yet.'}
            </p>
            <ul data-about-credits="" className={`${LIST} jb:text-ui jb:text-text-primary`}>
              <li>
                <TextLink leaves href="https://www.geonames.org/">
                  GeoNames
                </TextLink>{' '}
                will supply the place names we use to match locations to
                countries and cities.
              </li>
              <li>
                <TextLink leaves href="https://www.wikidata.org/">
                  Wikidata
                </TextLink>{' '}
                will supply company facts such as founding year, headquarters
                and size.
              </li>
            </ul>
          </section>

          <section aria-labelledby="about-privacy" className={SECTION}>
            <h2 id="about-privacy" className={H2_CLASS}>
              Privacy notice
            </h2>
            <Line
              tone="notice"
              wraps
              data-privacy-draft=""
              className={P_CLASS}
            >
              {PRIVACY_DRAFT_LINE}
            </Line>
            <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
              This notice covers {PRODUCT_NAME}. Some processing described below is
              not live yet: today the report and suggest forms are not
              connected to storage (they answer that nothing has been saved),
              and the counters record nothing. Items marked &ldquo;Not live
              yet&rdquo; describe what will be stored when that storage goes
              live; the rest describes what happens when the site is hosted.
            </p>

            <div className={SUB} data-privacy-controller="">
              <h3 className={H3_CLASS}>Controller and contact</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                The controller is the operator of this site. You can reach them
                about how your data is handled at{' '}
                <TextLink href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </TextLink>
                .
              </p>
              {controllerDetails ? (
                <p
                  data-controller-details=""
                  className={`${P_CLASS} jb:text-ui jb:text-text-secondary`}
                >
                  {controllerDetails.postalAddress !== null
                    ? `${controllerDetails.legalName} · ${controllerDetails.postalAddress}`
                    : controllerDetails.legalName}
                </p>
              ) : (
                <p
                  data-controller-details=""
                  className={`${P_CLASS} jb:text-ui jb:text-text-secondary`}
                >
                  {CONTROLLER_DETAILS_MISSING_LINE}
                </p>
              )}
            </div>

            <div className={SUB} data-privacy-data="">
              <h3 className={H3_CLASS}>Data we process and why</h3>
              <ul className={`${LIST} jb:text-ui jb:text-text-primary`}>
                <li data-ip-hash="report-closed">
                  <strong className="jb:font-medium">
                    Reporting a closed job.
                  </strong>{' '}
                  Not live yet. When the form is connected to storage, it will
                  keep a salted hash of your IP address (HMAC with a daily
                  salt, kept 7 days, then deleted) used only to limit abuse:{' '}
                  {`at most ${RECHECK_DAILY_LIMIT} reports a day.`} The legal
                  basis is our legitimate interest in preventing abuse.
                </li>
                <li data-ip-hash="suggest-company">
                  <strong className="jb:font-medium">
                    Suggesting a company.
                  </strong>{' '}
                  Not live yet. When the form is connected to storage, it will
                  keep a salted hash of your IP address (HMAC with a daily
                  salt, kept 7 days, then deleted) used only to limit abuse:{' '}
                  {`at most ${SUGGEST_DAILY_LIMIT} suggestions a day.`} The
                  legal basis is our legitimate interest in preventing abuse.
                  The raw IP address is never stored.
                </li>
                <li data-privacy-suggestion-text="">
                  <strong className="jb:font-medium">
                    Suggestion text.
                  </strong>{' '}
                  Not live yet. When stored, we keep the company name, careers
                  URL and optional note you send until the suggestion has been
                  handled.
                </li>
                <li>
                  <strong className="jb:font-medium">Country.</strong> When the
                  site is hosted, the country of the request is read to choose
                  the default region for the results page and is not stored.
                </li>
                <li data-privacy-counters="">
                  <strong className="jb:font-medium">Counters.</strong> Not
                  live yet. When counting goes live, we keep aggregated
                  counters that carry no identifier: views per region,
                  click-outs and alert interest.
                </li>
              </ul>
              <p
                data-privacy-device=""
                className={`${P_CLASS} jb:text-ui jb:text-text-primary`}
              >
                We set no cookies, and nothing is stored on your device today.
              </p>
            </div>

            <div className={SUB} data-privacy-retention="">
              <h3 className={H3_CLASS}>How long we keep it</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                Salted IP hashes are kept for 7 days and then deleted.
                Suggestion text is kept until the suggestion has been handled.
              </p>
            </div>

            <div className={SUB} data-privacy-processors="">
              <h3 className={H3_CLASS}>Processors</h3>
              <p
                data-processors-intro=""
                className={`${P_CLASS} jb:text-ui jb:text-text-primary`}
              >
                No processor receives data today because nothing is deployed.
              </p>
              <ul className={`${LIST} jb:text-ui jb:text-text-primary`}>
                <li data-processor="vercel">
                  <strong className="jb:font-medium">Vercel</strong> — hosting
                  (not live yet).
                </li>
                <li data-processor="upstash">
                  <strong className="jb:font-medium">Upstash</strong> —
                  rate-limit and counter storage when the data pipeline goes
                  live (not live yet).
                </li>
                <li data-processor="neon">
                  <strong className="jb:font-medium">Neon</strong> — database
                  for suggestions and job data when the data pipeline goes live
                  (not live yet).
                </li>
                <li data-processor="github">
                  <strong className="jb:font-medium">GitHub</strong> — automated
                  pipeline runs when the data pipeline goes live (not live
                  yet).
                </li>
                <li data-processor="anthropic">
                  <strong className="jb:font-medium">Anthropic</strong> — model
                  calls on posting text with personal data removed when the
                  data pipeline goes live (not live yet).
                </li>
              </ul>
            </div>

            <div className={SUB} data-privacy-rights="">
              <h3 className={H3_CLASS}>Your rights</h3>
              <p className={`${P_CLASS} jb:text-ui jb:text-text-primary`}>
                You have the rights of access, rectification, erasure,
                restriction of processing and objection, and the right to
                complain to a supervisory authority. To exercise any of these
                rights, email{' '}
                <TextLink href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </TextLink>
                .
              </p>
            </div>
          </section>
        </div>
      </Page>
    </AppShell>
  );
}

export default function AboutRoute() {
  return <AboutPage />;
}
