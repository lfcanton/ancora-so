import type { AskContext } from '../../../lib/ask';
import type { NamedRegion } from '../../../lib/filters';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';

/** Dictionary inputs for the AskField stories, tests and e2e runs. */
export const SAMPLE_ASK_CONTEXT: AskContext = {
  companies: [
    'Aurelia Travel',
    'Lumen Health',
    'Head Hunters',
    'Pantry & Co',
    'Reading Room',
  ],
  cities: SAMPLE_FACETS.cities.map((city) => city.value),
  countries: SAMPLE_FACETS.countries
    .filter((country) => country.region !== 'all')
    .map((country) => ({
      code: country.value,
      name: country.label,
      region: country.region as NamedRegion,
    })),
  industries: SAMPLE_FACETS.industries
    .filter((industry) => industry.value !== 'Not stated')
    .map((industry) => industry.label),
  roles: Object.fromEntries(
    SAMPLE_FACETS.roles.map((role) => [role.value, role.label]),
  ),
};
