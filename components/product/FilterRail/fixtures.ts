import type {
  CountryFacetOption,
  FilterFacets,
  FilterState,
  Region,
} from '../../../lib/filters';
import { defaultFilters } from '../../../lib/filters';

export const SAMPLE_REGION_FROM_LOCATION: Region = 'Europe';

const COUNTRIES: CountryFacetOption[] = [
  { value: 'DE', label: 'Germany', count: 8, region: 'Europe' },
  { value: 'GB', label: 'United Kingdom', count: 7, region: 'Europe' },
  { value: 'FR', label: 'France', count: 5, region: 'Europe' },
  { value: 'ES', label: 'Spain', count: 4, region: 'Europe' },
  { value: 'NL', label: 'Netherlands', count: 4, region: 'Europe' },
  { value: 'PT', label: 'Portugal', count: 3, region: 'Europe' },
  { value: 'SE', label: 'Sweden', count: 2, region: 'Europe' },
  { value: 'CH', label: 'Switzerland', count: 2, region: 'Europe' },
  { value: 'IE', label: 'Ireland', count: 2, region: 'Europe' },
  { value: 'IT', label: 'Italy', count: 2, region: 'Europe' },
  { value: 'NO', label: 'Norway', count: 1, region: 'Europe' },
  { value: 'AT', label: 'Austria', count: 1, region: 'Europe' },
  { value: 'DK', label: 'Denmark', count: 1, region: 'Europe' },
  { value: 'FI', label: 'Finland', count: 1, region: 'Europe' },
  { value: 'BE', label: 'Belgium', count: 1, region: 'Europe' },
  { value: 'US', label: 'United States', count: 3, region: 'North America' },
  { value: 'CA', label: 'Canada', count: 2, region: 'North America' },
  { value: 'NZ', label: 'New Zealand', count: 1, region: 'Asia-Pacific' },
];

export const SAMPLE_FACETS: FilterFacets = {
  total: 42,
  fields: [{ value: 'design', label: 'Design', count: 42 }],
  roles: [
    { value: 'product', label: 'Product design', count: 17 },
    { value: 'uxui', label: 'UX/UI', count: 9 },
    { value: 'research', label: 'UX research', count: 6 },
    { value: 'interaction', label: 'Interaction', count: 4 },
    { value: 'content', label: 'Content design / UX writing', count: 4 },
    { value: 'systems', label: 'Design systems', count: 2 },
    { value: 'service', label: 'Service design', count: 1 },
    { value: 'ops', label: 'Design ops', count: 0 },
  ],
  levels: [
    { value: 'Junior', label: 'Junior', count: 3 },
    { value: 'Mid', label: 'Mid', count: 9 },
    { value: 'Senior', label: 'Senior', count: 17 },
    { value: 'Staff', label: 'Staff', count: 5 },
    { value: 'Principal', label: 'Principal', count: 1 },
    { value: 'Manager', label: 'Manager', count: 4 },
    { value: 'Head', label: 'Head', count: 2 },
    { value: 'Director+', label: 'Director+', count: 0 },
    { value: 'Not stated', label: 'Not stated', count: 1 },
  ],
  modes: [
    { value: 'remote', label: 'Remote', count: 18 },
    { value: 'hybrid', label: 'Hybrid', count: 14 },
    { value: 'onsite', label: 'On-site', count: 8 },
    { value: 'none', label: 'Not stated', count: 2 },
  ],
  remoteFrom: [
    { value: 'Anywhere', label: 'Anywhere', count: 5 },
    { value: 'Europe', label: 'Europe', count: 9 },
    { value: 'North America', label: 'North America', count: 2 },
    { value: 'United Kingdom', label: 'United Kingdom', count: 1 },
    { value: 'Spain', label: 'Spain', count: 1 },
    { value: 'Not stated', label: 'Not stated', count: 4 },
  ],
  countries: COUNTRIES,
  cities: [
    { value: 'Berlin', label: 'Berlin', count: 4 },
    { value: 'London', label: 'London', count: 4 },
    { value: 'Munich', label: 'Munich', count: 3 },
    { value: 'Paris', label: 'Paris', count: 3 },
    { value: 'Madrid', label: 'Madrid', count: 2 },
    { value: 'Barcelona', label: 'Barcelona', count: 2 },
    { value: 'Amsterdam', label: 'Amsterdam', count: 2 },
    { value: 'New York', label: 'New York', count: 2 },
    { value: 'Rotterdam', label: 'Rotterdam', count: 1 },
    { value: 'Stockholm', label: 'Stockholm', count: 1 },
    { value: 'Oslo', label: 'Oslo', count: 1 },
    { value: 'Zurich', label: 'Zurich', count: 1 },
    { value: 'Vienna', label: 'Vienna', count: 1 },
    { value: 'Dublin', label: 'Dublin', count: 1 },
    { value: 'Milan', label: 'Milan', count: 1 },
    { value: 'Lisbon', label: 'Lisbon', count: 1 },
    { value: 'Austin', label: 'Austin', count: 1 },
    { value: 'Auckland', label: 'Auckland', count: 1 },
  ],
  industries: [
    { value: 'Health', label: 'Health', count: 3 },
    { value: 'Software & SaaS', label: 'Software & SaaS', count: 3 },
    { value: 'Banking & insurance', label: 'Banking & insurance', count: 3 },
    { value: 'Fintech', label: 'Fintech', count: 2 },
    { value: 'Mobility', label: 'Mobility', count: 2 },
    { value: 'Logistics', label: 'Logistics', count: 2 },
    { value: 'Food & retail', label: 'Food & retail', count: 2 },
    { value: 'AI & data', label: 'AI & data', count: 2 },
    { value: 'Energy', label: 'Energy', count: 2 },
    { value: 'Education', label: 'Education', count: 2 },
    { value: 'Travel', label: 'Travel', count: 2 },
    { value: 'Robotics & hardware', label: 'Robotics & hardware', count: 1 },
    { value: 'Gaming', label: 'Gaming', count: 1 },
    { value: 'Not stated', label: 'Not stated', count: 1 },
    { value: 'Government', label: 'Government & public sector', count: 0 },
  ],
  types: [
    { value: 'Full-time', label: 'Full-time', count: 30 },
    { value: 'Contract', label: 'Contract', count: 5 },
    { value: 'Part-time', label: 'Part-time', count: 3 },
    { value: 'Internship', label: 'Internship', count: 2 },
    { value: 'Not stated', label: 'Not stated', count: 2 },
  ],
  sources: [
    { value: 'Greenhouse', label: 'Greenhouse', count: 8 },
    { value: 'Ashby', label: 'Ashby', count: 7 },
    { value: 'Lever', label: 'Lever', count: 6 },
    { value: 'Personio', label: 'Personio', count: 5 },
    { value: 'Workday', label: 'Workday', count: 4 },
    { value: 'Teamtailor', label: 'Teamtailor', count: 3 },
    { value: 'Recruitee', label: 'Recruitee', count: 3 },
    { value: 'Workable', label: 'Workable', count: 3 },
    { value: 'SmartRecruiters', label: 'SmartRecruiters', count: 3 },
  ],
  regions: [
    { value: 'Europe', label: 'Europe', count: 32 },
    { value: 'North America', label: 'North America', count: 6 },
    { value: 'Latin America', label: 'Latin America', count: 0 },
    { value: 'Asia-Pacific', label: 'Asia-Pacific', count: 2 },
    { value: 'Middle East & Africa', label: 'Middle East & Africa', count: 0 },
    { value: 'all', label: 'Worldwide', count: 42 },
  ],
  posted: [
    { value: '24h', label: 'Last 24 h', count: 8 },
    { value: '3d', label: 'Last 3 d', count: 16 },
    { value: '7d', label: 'Last 7 d', count: 24 },
    { value: '30d', label: 'Last 30 d', count: 33 },
    { value: 'any', label: 'Any time', count: 42 },
  ],
  salary: 19,
};

export const LONG_LABEL_FACETS: FilterFacets = {
  ...SAMPLE_FACETS,
  roles: [
    {
      value: 'product',
      label:
        'Product design, growth, monetisation and international marketplaces',
      count: 12,
    },
    {
      value: 'uxui',
      label: 'UX/UI and interaction design for regulated financial services',
      count: 8,
    },
    { value: 'research', label: 'UX research', count: 6 },
    { value: 'content', label: 'Content design / UX writing', count: 4 },
  ],
  cities: [
    {
      value: 'san-francisco',
      label: 'San Francisco Bay Area, including Oakland and San Jose',
      count: 3,
    },
    { value: 'Berlin', label: 'Berlin', count: 4 },
    { value: 'London', label: 'London', count: 4 },
  ],
  industries: [
    {
      value: 'health',
      label: 'Health, hospitals and public health systems',
      count: 3,
    },
    { value: 'Fintech', label: 'Fintech', count: 2 },
  ],
};

export function sampleDefaultState(
  regionFromLocation: Region = SAMPLE_REGION_FROM_LOCATION,
): FilterState {
  return defaultFilters(regionFromLocation);
}

export function sampleChangedState(
  regionFromLocation: Region = SAMPLE_REGION_FROM_LOCATION,
): FilterState {
  return {
    ...defaultFilters(regionFromLocation),
    roles: ['product', 'research'],
    levels: ['Senior'],
    modes: ['remote'],
    remoteFrom: ['Europe'],
    countries: ['DE'],
    cities: ['Berlin'],
    industries: ['Health'],
    types: ['Full-time'],
    sources: ['Greenhouse'],
    posted: '7d',
    salaryOnly: true,
  };
}

export function sampleMixedLevelState(): FilterState {
  return {
    ...defaultFilters(SAMPLE_REGION_FROM_LOCATION),
    levels: ['Senior', 'Staff'],
  };
}
