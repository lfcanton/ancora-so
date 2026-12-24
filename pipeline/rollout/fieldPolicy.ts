/**
 * The closed list of fields whose visibility `active_policy_version.field_policy` can switch (AC-Q6, contract C6, row D10c): the column groups
 * the rules mapper writes (each is a key of `field_meta`) and `summary` (model-written, D13). It is DATA: the snapshot builder (D14a) reads the
 * same names, `setFieldPolicy` refuses any other, and `toClassification.test.ts` proves that every key the mapper can put in `field_meta`
 * (but `role`, whose visibility is the taxonomy's `enabled` flag, not a field policy) is in this list.
 *
 * Pure: no import.
 */
export const FIELD_POLICY_FIELDS = [
  'seniority',
  'track',
  'employment_type',
  'work_mode',
  'remote_regions',
  'remote_countries',
  'countries',
  'city_ids',
  'salary',
  'summary',
] as const;

export type FieldPolicyField = (typeof FIELD_POLICY_FIELDS)[number];

export const isFieldPolicyField = (name: unknown): name is FieldPolicyField => typeof name === 'string' && (FIELD_POLICY_FIELDS as readonly string[]).includes(name);
