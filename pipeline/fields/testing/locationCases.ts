/**
 * Tables of cases for the location tests (row D10b): the parse of every written form, the collisions of a state or province code with a country code, bare cities
 * (with the numbers of the real place file), remote markers, regions and countries. DATA only; see `cases.ts` for the `real` and `synthetic` convention.
 */
import type { RemoteRegion } from '../types.ts';

export interface LocationExpect {
  /** The city text as the feed wrote it, or null. */
  readonly city: string | null;
  /** The country ISO code, or null. */
  readonly country: string | null;
  /** `true` when the city must be found in the place index inside that country (a `cityId` of a row whose country is `country`). */
  readonly id?: true;
  readonly admin?: string | null;
  readonly remote?: true;
  readonly mode?: 'remote' | 'hybrid';
  readonly regions?: readonly RemoteRegion[];
  readonly countries?: readonly string[];
}

/** `[one stored entry, the sub-locations it gives in order, real?]` */
export type LocationCase = readonly [entry: string, parsed: readonly LocationExpect[], real?: 'real'];

export const LOCATION_CASES: readonly LocationCase[] = [
  // the written forms of the brief
  ['San Francisco, CA', [{ city: 'San Francisco', country: 'US', admin: 'CA', id: true }], 'real'],
  ['San Francisco, CA • New York, NY • United States', [
    { city: 'San Francisco', country: 'US', admin: 'CA', id: true },
    { city: 'New York', country: 'US', admin: 'NY', id: true },
    { city: null, country: 'US' },
  ], 'real'],
  ['Eindhoven, Noord-Brabant, Nederland', [{ city: 'Eindhoven', country: 'NL', id: true }], 'real'],
  ['Nederland, Gelderland, Nederland', [{ city: null, country: 'NL' }], 'real'],
  ['Ingolstadt (HQ)', [{ city: 'Ingolstadt', country: 'DE', id: true }], 'real'],
  ['New York, NY (HQ)', [{ city: 'New York', country: 'US', admin: 'NY', id: true }], 'real'],
  ['Munich', [{ city: 'Munich', country: 'DE', id: true }]],
  ['Berlin', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['München', [{ city: 'München', country: 'DE', id: true }]],
  ['Berlin, Germany', [{ city: 'Berlin', country: 'DE', id: true }], 'real'],
  ['Berlin, Deutschland', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['London, UK', [{ city: 'London', country: 'GB', id: true }], 'real'],
  ['London, United Kingdom', [{ city: 'London', country: 'GB', id: true }], 'real'],
  ['London, England', [{ city: 'London', country: 'GB', admin: 'England', id: true }], 'real'],
  ['London, England, United Kingdom', [{ city: 'London', country: 'GB', admin: 'England', id: true }]],
  ['Edinburgh, Scotland', [{ city: 'Edinburgh', country: 'GB', admin: 'Scotland', id: true }]],
  ['Cardiff, Wales, UK', [{ city: 'Cardiff', country: 'GB', admin: 'Wales', id: true }]],
  ['Belfast, Northern Ireland', [{ city: 'Belfast', country: 'GB', admin: 'Northern Ireland', id: true }]],
  ['England', [{ city: null, country: 'GB', admin: 'England' }]],
  ['Washington, D.C.', [{ city: 'Washington', country: 'US', admin: 'DC', id: true }], 'real'],
  ['Washington, DC, United States', [{ city: 'Washington', country: 'US', admin: 'DC', id: true }]],
  ['Washington DC', [{ city: 'Washington DC', country: 'US', id: true }]],
  ['Austin, Texas, United States', [{ city: 'Austin', country: 'US', admin: 'TX', id: true }]],
  ['Austin, TX, USA', [{ city: 'Austin', country: 'US', admin: 'TX', id: true }]],
  ['Austin TX', [{ city: 'Austin', country: 'US', admin: 'TX', id: true }]],
  ['Texas', [{ city: null, country: 'US', admin: 'TX' }]],
  ['Stockholm, SWE', [{ city: 'Stockholm', country: 'SE', id: true }], 'real'],
  ['Paris, France', [{ city: 'Paris', country: 'FR', id: true }], 'real'],
  ['Paris, TX', [{ city: 'Paris', country: 'US', admin: 'TX', id: true }]],
  ['Singapore, Singapore', [{ city: 'Singapore', country: 'SG', id: true }], 'real'],
  ['Singapore', [{ city: null, country: 'SG' }], 'real'],
  ['Luxembourg', [{ city: null, country: 'LU' }]],
  ['Mexico', [{ city: null, country: 'MX' }]],
  ['Jersey City, NJ', [{ city: 'Jersey City', country: 'US', admin: 'NJ', id: true }]],
  ['Mexico City', [{ city: 'Mexico City', country: 'MX', id: true }]],
  ['Greater London', [{ city: 'Greater London', country: 'GB', id: true }]],
  ['Greater Boston Area', [{ city: 'Greater Boston Area', country: 'US', id: true }]],
  ['San Francisco Bay Area', [{ city: 'San Francisco Bay Area', country: null }]],
  ['London Area', [{ city: 'London Area', country: 'GB', id: true }]],
  ['Washington, D.C. • London, UK', [{ city: 'Washington', country: 'US', admin: 'DC', id: true }, { city: 'London', country: 'GB', id: true }]],
  // collisions: a state or province code that is also a country code
  ['San Francisco, CA', [{ city: 'San Francisco', country: 'US', admin: 'CA', id: true }], 'real'],
  ['Toronto, ON', [{ city: 'Toronto', country: 'CA', admin: 'ON', id: true }], 'real'],
  ['Toronto, CA', [{ city: 'Toronto', country: 'CA', id: true }]],
  ['Vancouver, BC', [{ city: 'Vancouver', country: 'CA', admin: 'BC', id: true }]],
  ['Montréal, QC', [{ city: 'Montréal', country: 'CA', admin: 'QC', id: true }]],
  ['Wilmington, DE', [{ city: 'Wilmington', country: 'US', admin: 'DE', id: true }]],
  ['Berlin, DE', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['Mumbai, IN', [{ city: 'Mumbai', country: 'IN', id: true }]],
  ['Indianapolis, IN', [{ city: 'Indianapolis', country: 'US', admin: 'IN', id: true }]],
  ['Chicago, IL', [{ city: 'Chicago', country: 'US', admin: 'IL', id: true }], 'real'],
  ['Tel Aviv, IL', [{ city: 'Tel Aviv', country: 'IL', id: true }]],
  ['Philadelphia, PA', [{ city: 'Philadelphia', country: 'US', admin: 'PA', id: true }]],
  ['Panama City, PA', [{ city: 'Panama City', country: 'PA', id: true }]],
  ['Baltimore, MD', [{ city: 'Baltimore', country: 'US', admin: 'MD', id: true }]],
  ['Chisinau, MD', [{ city: 'Chisinau', country: 'MD', id: true }]],
  ['Denver, CO', [{ city: 'Denver', country: 'US', admin: 'CO', id: true }], 'real'],
  ['Bogota, CO', [{ city: 'Bogota', country: 'CO', id: true }]],
  ['Atlanta, GA', [{ city: 'Atlanta', country: 'US', admin: 'GA', id: true }]],
  ['Tbilisi, Georgia', [{ city: 'Tbilisi', country: 'GE', id: true }]],
  ['Atlanta, Georgia', [{ city: 'Atlanta', country: 'US', admin: 'GA', id: true }]],
  ['Jakarta, ID', [{ city: 'Jakarta', country: 'ID', id: true }]],
  ['Boise, ID', [{ city: 'Boise', country: 'US', admin: 'ID', id: true }]],
  ['Lima, PE', [{ city: 'Lima', country: 'PE', id: true }]],
  ['Norfolk, VA', [{ city: 'Norfolk', country: 'US', admin: 'VA', id: true }], 'real'],
  // a collision with no candidate on either side: no guess, the city text is kept
  ['Zzyzx, CA', [{ city: 'Zzyzx', country: null }]],
  ['Heythuysen, DE', [{ city: 'Heythuysen', country: null }]],
  ['Nowhereville, IN', [{ city: 'Nowhereville', country: null }]],
  // a lone code is read as the country
  ['CA', [{ city: null, country: 'CA' }]],
  ['DE', [{ city: null, country: 'DE' }]],
  // bare cities: one country, or the written 5x rule
  ['Cambridge', [{ city: 'Cambridge', country: null }]],
  ['Valencia', [{ city: 'Valencia', country: null }]],
  ['Birmingham', [{ city: 'Birmingham', country: 'GB', id: true }]],
  ['Manchester', [{ city: 'Manchester', country: null }]],
  ['Springfield', [{ city: 'Springfield', country: 'US', id: true }]],
  ['Frankfurt', [{ city: 'Frankfurt', country: 'DE', id: true }]],
  ['Rome', [{ city: 'Rome', country: null }]],
  ['Santiago', [{ city: 'Santiago', country: null }]],
  ['Zzyzx', [{ city: 'Zzyzx', country: null }]],
  ['Cambridge, UK', [{ city: 'Cambridge', country: 'GB', id: true }]],
  ['Cambridge, MA', [{ city: 'Cambridge', country: 'US', admin: 'MA', id: true }]],
  ['Valencia, Spain', [{ city: 'Valencia', country: 'ES', id: true }]],
  ['Valencia, Venezuela', [{ city: 'Valencia', country: 'VE', id: true }]],
  ['Eindhoven', [{ city: 'Eindhoven', country: 'NL', id: true }], 'real'],
  // a country is read BEFORE the city index
  ['Nederland', [{ city: null, country: 'NL' }]],
  ['Germany', [{ city: null, country: 'DE' }]],
  ['Deutschland', [{ city: null, country: 'DE' }]],
  ['United States', [{ city: null, country: 'US' }]],
  ['USA', [{ city: null, country: 'US' }]],
  ['U.S.', [{ city: null, country: 'US' }]],
  ['United States of America', [{ city: null, country: 'US' }]],
  ['UK', [{ city: null, country: 'GB' }]],
  ['España', [{ city: null, country: 'ES' }]],
  ['Österreich', [{ city: null, country: 'AT' }]],
  ['Schweiz', [{ city: null, country: 'CH' }]],
  ['Suisse', [{ city: null, country: 'CH' }]],
  ['Svizzera', [{ city: null, country: 'CH' }]],
  ['Polska', [{ city: null, country: 'PL' }]],
  ['Sverige', [{ city: null, country: 'SE' }]],
  ['Italia', [{ city: null, country: 'IT' }]],
  ['België', [{ city: null, country: 'BE' }]],
  ['Brasil', [{ city: null, country: 'BR' }]],
  ['Portugal', [{ city: null, country: 'PT' }]],
  // region words give no country
  ['EMEA', [{ city: null, country: null }]],
  ['Europe', [{ city: null, country: null }]],
  ['DACH', [{ city: null, country: null }]],
  ['Multiple Locations', [{ city: null, country: null }]],
  ['N/A', [{ city: null, country: null }]],
  // not a place, or a markers-only entry
  ['(HQ)', [{ city: null, country: null }]],
  ['', []],
  ['   ', []],
  // several sub-locations in one entry
  ['Berlin • Munich | Hamburg; Cologne\nVienna', [
    { city: 'Berlin', country: 'DE', id: true },
    { city: 'Munich', country: 'DE', id: true },
    { city: 'Hamburg', country: 'DE', id: true },
    { city: 'Cologne', country: 'DE', id: true },
    { city: 'Vienna', country: 'AT', id: true },
  ]],
];

/** Remote markers, regions and countries: the entry, then what its sub-locations carry. */
export const REMOTE_CASES: readonly LocationCase[] = [
  ['Remote', [{ city: null, country: null, remote: true, mode: 'remote' }]],
  ['Remote (US)', [{ city: null, country: 'US', remote: true, mode: 'remote', countries: ['US'] }], 'real'],
  ['Remote (Canada)', [{ city: null, country: 'CA', remote: true, mode: 'remote', countries: ['CA'] }], 'real'],
  ['Remote (UK)', [{ city: null, country: 'GB', remote: true, mode: 'remote', countries: ['GB'] }], 'real'],
  ['Remote - US, Canada', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['US', 'CA'] }]],
  ['Remote, Germany, Austria, Switzerland', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['DE', 'AT', 'CH'] }]],
  ['Remote - Berlin, Germany', [{ city: 'Berlin', country: 'DE', id: true, remote: true, mode: 'remote', countries: ['DE'] }]],
  ['Remote (US or Canada)', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['US', 'CA'] }], 'real'],
  ['Remote - EMEA', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['emea'] }]],
  ['Remote, Europe', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['europe'] }]],
  ['Remote EU', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['eu'] }]],
  ['Europe (Remote)', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['europe'] }]],
  ['EU Remote', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['eu'] }]],
  ['Remote - Spain', [{ city: null, country: 'ES', remote: true, mode: 'remote', countries: ['ES'] }]],
  ['Remote in Canada', [{ city: null, country: 'CA', remote: true, mode: 'remote', countries: ['CA'] }]],
  ['Remote, DACH', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['DE', 'AT', 'CH'] }]],
  ['Remote - Nordics', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['DK', 'FI', 'IS', 'NO', 'SE'] }]],
  ['Remote, Benelux', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['BE', 'NL', 'LU'] }]],
  ['Remote (UK and Ireland)', [{ city: null, country: null, remote: true, mode: 'remote', countries: ['GB', 'IE'] }]],
  ['Remote - North America', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['north-america'] }]],
  ['Remote - LATAM', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['latin-america'] }]],
  ['Remote - APAC', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['asia-pacific'] }]],
  ['Remote - Worldwide', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['worldwide'] }]],
  ['Anywhere', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['worldwide'] }]],
  ['Home Office', [{ city: null, country: null, remote: true, mode: 'remote' }]],
  ['Distributed', [{ city: null, country: null, remote: true, mode: 'remote' }]],
  ['Weltweit', [{ city: null, country: null }]],
  ['Remote - Weltweit', [{ city: null, country: null, remote: true, mode: 'remote', regions: ['worldwide'] }]],
  ['À distance, France', [{ city: null, country: 'FR', remote: true, mode: 'remote', countries: ['FR'] }]],
  ['Remoto - España', [{ city: null, country: 'ES', remote: true, mode: 'remote', countries: ['ES'] }]],
  ['Thuiswerk, Nederland', [{ city: null, country: 'NL', remote: true, mode: 'remote', countries: ['NL'] }]],
  ['Zdalnie, Polska', [{ city: null, country: 'PL', remote: true, mode: 'remote', countries: ['PL'] }]],
  ['Distans, Sverige', [{ city: null, country: 'SE', remote: true, mode: 'remote', countries: ['SE'] }]],
  ['Remoto, Italia', [{ city: null, country: 'IT', remote: true, mode: 'remote', countries: ['IT'] }]],
  ['Berlin (Remote)', [{ city: 'Berlin', country: 'DE', id: true, remote: true, mode: 'remote' }]],
  ['Berlin, Germany (Remote)', [{ city: 'Berlin', country: 'DE', id: true, remote: true, mode: 'remote', countries: ['DE'] }]],
  ['London (Hybrid)', [{ city: 'London', country: 'GB', id: true, mode: 'hybrid' }]],
  ['London, UK - Hybrid', [{ city: 'London', country: 'GB', id: true, mode: 'hybrid' }]],
  ['Berlin (On-site)', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['Berlin (Primary)', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['Berlin HQ', [{ city: 'Berlin', country: 'DE', id: true }]],
  ['Remote/Hybrid', [{ city: null, country: null }]],
  ['Remote Sensing Lab', [{ city: 'Remote Sensing Lab', country: null }]],
  ['Remote • London (Hybrid) • Berlin', [
    { city: null, country: null, remote: true, mode: 'remote' },
    { city: 'London', country: 'GB', id: true, mode: 'hybrid' },
    { city: 'Berlin', country: 'DE', id: true },
  ]],
];

/** Region phrases and countries: each phrase of a table must read as it says (a few spot checks; the tables are generated in the tests). */
export const REGION_SPOT_CASES: readonly (readonly [phrase: string, regions: readonly RemoteRegion[]])[] = [
  ['Remote - Europe', ['europe']],
  ['Remote - European Union', ['eu']],
  ['Remote - EMEA', ['emea']],
  ['Remote - Americas', ['americas']],
  ['Remote - MEA', ['middle-east-africa']],
  ['Remote - Asia Pacific', ['asia-pacific']],
  ['Remote - Global', ['worldwide']],
  ['Remote - Worldwide', ['worldwide']],
  ['Remote - en todo el mundo', ['worldwide']],
  ['Remote - mondial', ['worldwide']],
  ['Remote - wereldwijd', ['worldwide']],
  ['Remote - América Latina', ['latin-america']],
];

/** Wider or narrower areas that must NOT be mapped to a region (they would over-claim). */
export const REGION_REFUSED: readonly string[] = ['Remote - South America', 'Remote - MENA', 'Remote - EEA', 'Remote - Africa', 'Remote - Asia', 'Remote - Middle East', 'Remote - Central Europe'];
