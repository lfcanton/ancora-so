/**
 * Versioned field and role taxonomy (row F0, field-scope §§1–3 and 12).
 *
 * This is the only production module that names a field or a role. Every
 * helper takes an optional taxonomy as its last argument so tests can inject
 * a multi-field taxonomy without adding invented fields to production.
 */

export type FieldStatus = 'live' | 'later' | 'withdrawn';

export interface FieldCopy {
  /** Noun form used in scope copy ("design roles", "design and marketing"). */
  readonly noun: string;
  /** Adjective form used to qualify roles ("design roles"). */
  readonly adjective: string;
}

export interface Field {
  readonly key: string;
  readonly label: string;
  readonly status: FieldStatus;
  readonly copy: FieldCopy;
}

export interface Role {
  readonly key: string;
  readonly label: string;
  readonly field: string;
  readonly aliases?: readonly string[];
}

export interface Taxonomy {
  readonly revision: string;
  readonly fields: readonly Field[];
  readonly roles: readonly Role[];
}

export const TAXONOMY_REVISION = '1';

/**
 * Production taxonomy (R1, J17): exactly one live field, `design`, and no
 * invented fields. Later and withdrawn fields exist only in test taxonomies.
 */
export const FIELDS: readonly Field[] = [
  {
    key: 'design',
    label: 'Design',
    status: 'live',
    copy: { noun: 'design', adjective: 'design' },
  },
];

/** Roles in config order, using the sample fixture's existing role keys. */
export const ROLES: readonly Role[] = [
  {
    key: 'product',
    label: 'Product design',
    field: 'design',
    aliases: ['product design', 'product designer', 'product designers'],
  },
  {
    key: 'uxui',
    label: 'UX/UI',
    field: 'design',
    aliases: [
      'ux/ui',
      'ui/ux',
      'ux ui',
      'ui designer',
      'ui designers',
      'ux designer',
      'ux designers',
      'ui design',
    ],
  },
  {
    key: 'interaction',
    label: 'Interaction',
    field: 'design',
    aliases: [
      'interaction design',
      'interaction designer',
      'interaction designers',
    ],
  },
  {
    key: 'research',
    label: 'UX research',
    field: 'design',
    aliases: ['ux research', 'ux researcher', 'user research', 'researcher', 'research'],
  },
  {
    key: 'content',
    label: 'Content design / UX writing',
    field: 'design',
    aliases: [
      'content design',
      'content designer',
      'ux writing',
      'ux writer',
      'copywriter',
    ],
  },
  {
    key: 'systems',
    label: 'Design systems',
    field: 'design',
    aliases: ['design systems', 'design system'],
  },
  {
    key: 'service',
    label: 'Service design',
    field: 'design',
    aliases: ['service design', 'service designer'],
  },
  {
    key: 'ops',
    label: 'Design ops',
    field: 'design',
    aliases: ['design ops', 'designops'],
  },
];

export const TAXONOMY: Taxonomy = {
  revision: TAXONOMY_REVISION,
  fields: FIELDS,
  roles: ROLES,
};

/** Config-order index of a field, or -1 when the key is not configured. */
export function fieldOrder(
  fieldKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): number {
  return taxonomy.fields.findIndex((field) => field.key === fieldKey);
}

/** Config-order index of a role, or -1 when the key is not configured. */
export function roleOrder(
  roleKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): number {
  return taxonomy.roles.findIndex((role) => role.key === roleKey);
}

export function fieldOfKey(
  fieldKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): Field | undefined {
  return taxonomy.fields.find((field) => field.key === fieldKey);
}

export function fieldOfRole(
  roleKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): Field | undefined {
  const role = taxonomy.roles.find((item) => item.key === roleKey);
  if (!role) return undefined;
  return fieldOfKey(role.field, taxonomy);
}

export function liveFields(taxonomy: Taxonomy = TAXONOMY): Field[] {
  return taxonomy.fields.filter((field) => field.status === 'live');
}

export function rolesOfField(
  fieldKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): Role[] {
  return taxonomy.roles.filter((role) => role.field === fieldKey);
}
