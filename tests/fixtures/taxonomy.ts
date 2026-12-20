/**
 * Test-only taxonomies (row F0). Production names only `design`; tests inject
 * `marketing` and `engineering` fields and their roles.
 */
import {
  FIELDS,
  ROLES,
  type Field,
  type FieldStatus,
  type Role,
  type Taxonomy,
} from '../../lib/taxonomy';

export const DESIGN_FIELD: Field = FIELDS[0];

export const MARKETING_FIELD: Field = {
  key: 'marketing',
  label: 'Marketing',
  status: 'live',
  copy: { noun: 'marketing', adjective: 'marketing' },
};

export const ENGINEERING_FIELD: Field = {
  key: 'engineering',
  label: 'Engineering',
  status: 'live',
  copy: { noun: 'engineering', adjective: 'engineering' },
};

export const MARKETING_ROLES: readonly Role[] = [
  {
    key: 'growth',
    label: 'Growth',
    field: 'marketing',
    aliases: ['growth marketing'],
  },
  {
    key: 'brand',
    label: 'Brand',
    field: 'marketing',
    aliases: ['brand marketing'],
  },
];

export const ENGINEERING_ROLES: readonly Role[] = [
  {
    key: 'frontend',
    label: 'Frontend',
    field: 'engineering',
    aliases: ['frontend engineer'],
  },
  {
    key: 'backend',
    label: 'Backend',
    field: 'engineering',
    aliases: ['backend engineer'],
  },
];

export const THREE_FIELD_TAXONOMY: Taxonomy = {
  revision: 'test-3',
  fields: [DESIGN_FIELD, MARKETING_FIELD, ENGINEERING_FIELD],
  roles: [...ROLES, ...MARKETING_ROLES, ...ENGINEERING_ROLES],
};

export const TEST_TAXONOMY: Taxonomy = THREE_FIELD_TAXONOMY;

const BENCHMARK_MARKETING_ROLES: readonly Role[] = [
  'growth',
  'brand',
  'campaigns',
  'lifecycle',
  'seo',
  'performance',
  'partnerships',
  'marketing-ops',
].map((key) => ({
  key,
  label: key,
  field: 'marketing',
  aliases: [key.replace(/-/g, ' ')],
}));

const BENCHMARK_ENGINEERING_ROLES: readonly Role[] = [
  'frontend',
  'backend',
  'mobile',
  'platform',
  'infrastructure',
  'quality',
  'data-platform',
  'security',
].map((key) => ({
  key,
  label: key,
  field: 'engineering',
  aliases: [key.replace(/-/g, ' ')],
}));

/** Benchmark-only taxonomy: 3 live fields, 8 roles each (W1b item 5). */
export const BENCHMARK_TAXONOMY: Taxonomy = {
  revision: 'bench-1',
  fields: [DESIGN_FIELD, MARKETING_FIELD, ENGINEERING_FIELD],
  roles: [
    ...ROLES,
    ...BENCHMARK_MARKETING_ROLES,
    ...BENCHMARK_ENGINEERING_ROLES,
  ],
};

export function withFieldStatus(
  taxonomy: Taxonomy,
  fieldKey: string,
  status: FieldStatus,
): Taxonomy {
  return {
    ...taxonomy,
    fields: taxonomy.fields.map((field) =>
      field.key === fieldKey ? { ...field, status } : field,
    ),
  };
}

export function withFieldStatuses(
  taxonomy: Taxonomy,
  statuses: Readonly<Record<string, FieldStatus>>,
): Taxonomy {
  return {
    ...taxonomy,
    fields: taxonomy.fields.map((field) =>
      statuses[field.key] ? { ...field, status: statuses[field.key] } : field,
    ),
  };
}
