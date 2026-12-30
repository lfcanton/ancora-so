import type { JobFacts, SimilarRole } from './types';

export const SAMPLE_LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' fill='%232f9e8f'/%3E%3Ccircle cx='12' cy='12' r='5' fill='white'/%3E%3C/svg%3E";

export const SAMPLE_COMPANY = {
  name: 'Lumen Health',
  logo: SAMPLE_LOGO,
  website: 'lumenhealth.example',
  industry: 'Health',
  founded: 2016,
  headquarters: 'Berlin',
  size: '201–500',
  sizeYear: 2025,
  country: 'Germany',
  hiringSystem: 'Greenhouse',
  otherRoles: [
    { id: 'p1b', title: 'Product Designer, Patient App', href: '#job-p1b' },
    { id: 'p1c', title: 'UX Researcher', href: '#job-p1c' },
  ],
} as const;

export const SAMPLE_SIMILAR_ROLES: SimilarRole[] = [
  {
    id: 'p1',
    title: 'Senior Product Designer',
    company: 'Lumen Health',
    location: 'Berlin',
    logo: SAMPLE_LOGO,
    level: 'Senior',
    href: '#job-p1',
  },
  {
    id: 'p2',
    title: 'Product Designer, Payments',
    company: 'Fjordpay',
    location: 'Oslo',
    logo: SAMPLE_LOGO,
    level: 'Mid',
    href: '#job-p2',
  },
  {
    id: 'p5',
    title: 'Senior UX Researcher',
    company: 'Orbit Freight',
    location: 'Rotterdam',
    logo: null,
    level: 'Senior',
    href: '#job-p5',
  },
];

export function makeJobFacts(overrides: Partial<JobFacts> = {}): JobFacts {
  const base: JobFacts = {
    id: 'p1',
    title: 'Senior Product Designer',
    company: { ...SAMPLE_COMPANY, otherRoles: [...SAMPLE_COMPANY.otherRoles] },
    locations: [
      { city: 'Berlin', country: 'DE', region: 'Europe', matched: true },
    ],
    receipt: { checkedAgeMinutes: 72, checkedFallback: 'Dec 20, 10:42' },
    allowSummary: true,
    summary: {
      text: "Design the patient app's booking and results flows with a PM and four engineers.",
      confident: true,
    },
    focusTags: ['Mobile', 'Health', 'B2C'],
    basics: {
      level: 'Senior',
      workMode: 'hybrid',
      remoteFrom: null,
      remoteCountries: [],
      salary: '€75k–90k / year',
      posted: 'Dec 18',
      firstSeen: 'Dec 18',
    },
    fromPosting: {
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
    },
    closed: null,
  };

  return {
    ...base,
    ...overrides,
    company:
      overrides.company === undefined
        ? base.company
        : { ...base.company, ...overrides.company },
    receipt:
      overrides.receipt === undefined
        ? base.receipt
        : { ...base.receipt, ...overrides.receipt },
    basics:
      overrides.basics === undefined
        ? base.basics
        : overrides.basics === null
          ? null
          : { ...base.basics, ...overrides.basics },
    fromPosting:
      overrides.fromPosting === undefined
        ? base.fromPosting
        : overrides.fromPosting === null
          ? null
          : { ...base.fromPosting, ...overrides.fromPosting },
  };
}

export const FULL_JOB = makeJobFacts();

export const SPARSE_JOB = makeJobFacts({
  id: 'p17',
  title: 'Product Designer',
  company: {
    name: 'Kettle Studio',
    logo: null,
    website: null,
    industry: null,
    founded: null,
    headquarters: null,
    size: null,
    sizeYear: null,
    country: null,
    hiringSystem: null,
    otherRoles: [],
  },
  locations: [{ city: 'Stockholm', country: 'SE' }],
  receipt: { checkedAgeMinutes: 390, checkedFallback: undefined },
  allowSummary: false,
  summary: null,
  focusTags: [],
  basics: {
    level: null,
    workMode: 'remote',
    remoteFrom: null,
    remoteCountries: [],
    salary: null,
    posted: null,
    firstSeen: 'Dec 14',
  },
  fromPosting: {
    keySkills: null,
    experience: null,
    reportsTo: null,
    portfolio: null,
    interviews: null,
    equity: null,
    applyBy: null,
    languages: null,
    visa: null,
    relocation: null,
    workingHours: null,
    tools: null,
    employment: null,
    team: null,
  },
});

export const MULTI_LOCATION_JOB = makeJobFacts({
  id: 'p4',
  title: 'Staff Product Designer, Design Systems',
  company: {
    name: 'Quillstack',
    logo: SAMPLE_LOGO,
    website: 'quillstack.example',
    industry: 'Software & SaaS',
    founded: 2018,
    headquarters: 'London',
    size: '51–200',
    sizeYear: 2025,
    country: 'United Kingdom',
    hiringSystem: 'Lever',
    otherRoles: [{ id: 'p4b', title: 'Design Systems Lead', href: '#job-p4b' }],
  },
  locations: [
    { city: 'London', country: 'GB', region: 'Europe' },
    { city: 'Berlin', country: 'DE', region: 'Europe', matched: true },
    { city: 'Amsterdam', country: 'NL', region: 'Europe' },
  ],
  receipt: { checkedAgeMinutes: 108, checkedFallback: 'Dec 20, 10:42' },
  summary: {
    text: 'Lead the component library and its adoption across four product teams.',
    confident: true,
  },
  focusTags: ['Design systems', 'Platform', 'Web'],
  basics: {
    level: 'Staff',
    workMode: 'remote',
    remoteFrom: 'Europe',
    salary: '£95k–115k / year',
    posted: 'Dec 20',
    firstSeen: 'Dec 20',
  },
  fromPosting: {
    keySkills: ['Tokens', 'Documentation', 'Front-end awareness'],
    experience: null,
    reportsTo: 'Head of Design',
    portfolio: 'Portfolio required',
    interviews: null,
    equity: null,
    applyBy: 'Jan 1 · in 12 days',
    languages: ['English'],
    visa: 'No sponsorship',
    relocation: 'Relocation support',
    workingHours: 'Within UTC−1 to UTC+3',
    tools: ['Dovetail', 'Jira', 'Notion', 'Protopie'],
    employment: 'Full-time',
    team: 'Platform',
  },
});

export const CLOSED_JOB = makeJobFacts({
  id: 'p99',
  title: 'Senior Product Designer, Checkout',
  company: {
    name: 'Pantry & Co',
    logo: SAMPLE_LOGO,
    website: 'pantryco.example',
    industry: 'Food & retail',
    founded: 2015,
    headquarters: 'Stockholm',
    size: '201–500',
    sizeYear: 2025,
    country: 'Sweden',
    hiringSystem: 'Teamtailor',
    otherRoles: [{ id: 'p6', title: 'Content Designer', href: '#job-p6' }],
  },
  locations: [{ city: 'Gothenburg', country: 'SE', region: 'Europe' }],
  receipt: { checkedAgeMinutes: 198, checkedFallback: 'Dec 20, 10:42' },
  summary: {
    text: 'Design the checkout flow for a grocery delivery app.',
    confident: true,
  },
  focusTags: ['E-commerce', 'Mobile'],
  basics: {
    level: 'Senior',
    workMode: 'hybrid',
    remoteFrom: null,
    salary: null,
    posted: 'Nov 10',
    firstSeen: 'Nov 10',
  },
  fromPosting: {
    keySkills: null,
    experience: { min: 5, max: null },
    reportsTo: 'Head of Design',
    portfolio: null,
    interviews: null,
    equity: 'Equity offered',
    applyBy: null,
    languages: ['English', 'Swedish'],
    visa: null,
    relocation: null,
    workingHours: null,
    tools: ['Miro', 'Protopie'],
    employment: 'Full-time',
    team: 'Checkout',
  },
  closed: {
    closedOn: 'Dec 17',
    similarRoles: SAMPLE_SIMILAR_ROLES,
  },
});

export const LONG_TITLE_JOB = makeJobFacts({
  id: 'p8',
  title:
    'Senior Product Designer, growth and monetisation platforms, remote across Europe and North America',
  company: {
    name: 'Tessellate',
    logo: SAMPLE_LOGO,
    website: 'tessellate.example',
    industry: 'Software & SaaS',
    founded: 2021,
    headquarters: 'New York',
    size: '51–200',
    sizeYear: 2025,
    country: 'United States',
    hiringSystem: 'Ashby',
    otherRoles: [],
  },
  locations: [
    { city: 'New York', country: 'US', region: 'North America' },
  ],
  basics: {
    level: 'Senior',
    workMode: 'remote',
    remoteFrom: 'Anywhere',
    salary: '$140k–170k / year',
    posted: 'Dec 18',
  },
});

export const NOT_CONFIDENT_JOB = makeJobFacts({
  summary: {
    text: 'This guessed summary should never appear on screen.',
    confident: false,
  },
});

export const REMOTE_ONLY_COUNTRIES_JOB = makeJobFacts({
  id: 'p31',
  title: 'Senior Product Designer, Distributed Team',
  locations: [],
  basics: {
    level: 'Senior',
    workMode: 'remote',
    remoteFrom: null,
    remoteCountries: ['DE', 'FR'],
    salary: '€75k–90k / year',
    posted: 'Dec 18',
    firstSeen: 'Dec 18',
  },
});

export const REMOTE_ONLY_REGION_JOB = makeJobFacts({
  id: 'p32',
  title: 'UX Researcher, Remote Europe',
  locations: [],
  basics: {
    level: 'Mid',
    workMode: 'remote',
    remoteFrom: 'Europe',
    remoteCountries: [],
    salary: null,
    posted: 'Dec 17',
    firstSeen: 'Dec 17',
  },
});

export const REMOTE_ONLY_NONE_JOB = makeJobFacts({
  id: 'p33',
  title: 'Design Systems Designer, Remote',
  locations: [],
  basics: {
    level: 'Senior',
    workMode: 'remote',
    remoteFrom: null,
    remoteCountries: [],
    salary: null,
    posted: 'Dec 16',
    firstSeen: 'Dec 16',
  },
});

export const COUNTRY_ONLY_JOB = makeJobFacts({
  id: 'p35',
  title: 'Product Designer',
  locations: [],
  basics: {
    level: 'Mid',
    workMode: null,
    remoteFrom: null,
    remoteCountries: [],
    placeCountries: ['PL'],
    salary: 'PLN 180k–220k / year',
    posted: 'Dec 18',
    firstSeen: 'Dec 18',
  },
});

export const COUNTRY_ONLY_MULTI_JOB = makeJobFacts({
  id: 'p36',
  title: 'Senior Product Designer, Payments',
  locations: [],
  basics: {
    level: 'Senior',
    workMode: 'hybrid',
    remoteFrom: null,
    remoteCountries: [],
    placeCountries: ['US', 'CA'],
    salary: null,
    posted: 'Dec 19',
    firstSeen: 'Dec 19',
  },
});

export const REMOTE_ONLY_FOUR_JOB = makeJobFacts({
  id: 'p34',
  title: 'Content Designer, Distributed',
  locations: [],
  basics: {
    level: 'Mid',
    workMode: 'remote',
    remoteFrom: null,
    remoteCountries: ['DE', 'ES', 'FR', 'NL'],
    salary: null,
    posted: 'Dec 14',
    firstSeen: 'Dec 14',
  },
});
