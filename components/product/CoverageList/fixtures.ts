import type { CoverageCompany } from './types';

export const SAMPLE_COMPANY_LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' fill='%232f9e8f'/%3E%3Ccircle cx='12' cy='12' r='5' fill='white'/%3E%3C/svg%3E";

/**
 * Fictional sample companies (no real company appears). Names cover all three
 * statuses, an accented name for the accent-insensitive search, full and
 * partial Wikidata facts, and an active company with no logo.
 */
export const SAMPLE_COMPANIES: CoverageCompany[] = [
  {
    id: 'parcelo',
    name: 'Parcelo',
    logo: null,
    status: 'unreachable',
    hiringSystem: 'Teamtailor',
    country: 'Denmark',
    checkedAgeHours: 30,
    cadence: '30 min',
    website: 'parcelo.example',
    roles: [],
  },
  {
    id: 'meridian',
    name: 'Meridian Games',
    logo: SAMPLE_COMPANY_LOGO,
    status: 'checking',
    hiringSystem: 'Recruitee',
    country: 'Finland',
    checkedAgeHours: null,
    cadence: '1 h',
    website: 'meridiangames.example',
    industry: 'Gaming',
    founded: 2016,
    headquarters: 'Helsinki',
    size: '51–200',
    sizeYear: 2025,
    roles: [],
  },
  {
    id: 'lumen',
    name: 'Lumen Health',
    logo: SAMPLE_COMPANY_LOGO,
    status: 'active',
    hiringSystem: 'Greenhouse',
    country: 'Germany',
    checkedAgeHours: 1.2,
    cadence: '15 min',
    website: 'lumenhealth.example',
    industry: 'Health',
    founded: 2016,
    headquarters: 'Berlin',
    size: '201–500',
    sizeYear: 2025,
    roles: [
      {
        id: 'p1',
        title: 'Senior Product Designer',
        href: '#job-p1',
        subtitle: 'Berlin · Senior',
      },
      {
        id: 'p1b',
        title: 'Product Designer, Patient App',
        href: '#job-p1b',
        subtitle: 'Berlin · Mid',
      },
    ],
  },
  {
    id: 'fjordpay',
    name: 'Fjordpay',
    logo: null,
    status: 'active',
    hiringSystem: 'Ashby',
    country: 'Norway',
    checkedAgeHours: 0.6,
    cadence: '15 min',
    website: 'fjordpay.example',
    industry: 'Fintech',
    founded: 2019,
    headquarters: 'Oslo',
    size: null,
    sizeYear: null,
    roles: [
      {
        id: 'p2',
        title: 'Product Designer, Payments',
        href: '#job-p2',
        subtitle: 'Oslo · Mid',
      },
      {
        id: 'p2b',
        title: 'Design Systems Engineer',
        href: '#job-p2b',
        subtitle: 'Oslo · Senior',
      },
    ],
  },
  {
    id: 'northwind',
    name: 'Northwind Mobility',
    logo: SAMPLE_COMPANY_LOGO,
    status: 'active',
    hiringSystem: 'Personio',
    country: 'Germany',
    checkedAgeHours: 2.4,
    cadence: '1 h',
    website: null,
    industry: null,
    founded: null,
    headquarters: null,
    size: null,
    sizeYear: null,
    roles: [
      {
        id: 'p3',
        title: 'UX Designer',
        href: '#job-p3',
        subtitle: 'Munich · Mid',
      },
    ],
  },
  {
    id: 'diseno',
    name: 'Diseño Norte',
    logo: SAMPLE_COMPANY_LOGO,
    status: 'active',
    hiringSystem: 'Workday',
    country: 'Spain',
    checkedAgeHours: 1.5,
    cadence: '15 min',
    website: 'disenonorte.example',
    industry: 'Software & SaaS',
    founded: 2020,
    headquarters: 'Madrid',
    size: '11–50',
    sizeYear: 2024,
    roles: [
      {
        id: 'p4',
        title: 'Product Designer',
        href: '#job-p4',
        subtitle: 'Madrid · Senior',
      },
    ],
  },
];

export const FULL_FACTS_COMPANY = SAMPLE_COMPANIES[2];
export const NO_WIKIDATA_COMPANY = SAMPLE_COMPANIES[4];
export const SUBSET_CREDIT_COMPANY = SAMPLE_COMPANIES[3];
export const UNREACHABLE_COMPANY = SAMPLE_COMPANIES[0];
export const CHECKING_COMPANY = SAMPLE_COMPANIES[1];
