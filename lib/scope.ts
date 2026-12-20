/**
 * Pure field scope state and transitions (row F0, field-scope §§1, 4, 9 and
 * 12). No React, no DOM, no Next imports.
 *
 * Scope is two sets: live field keys and role keys. An empty `fields` array
 * means All tech roles. The per-field state (off, whole, narrowed) is always
 * derived, never stored.
 */

import {
  TAXONOMY,
  fieldOfKey,
  fieldOfRole,
  liveFields,
  rolesOfField,
  type Role,
  type Taxonomy,
} from './taxonomy';

export interface Scope {
  fields: string[];
  roles: string[];
}

export type FieldState = 'off' | 'whole' | 'narrowed';

export type ScopeNoticeCode = 'later' | 'withdrawn' | 'unknown';

export interface ScopeNotice {
  readonly code: ScopeNoticeCode;
  readonly field: string;
}

export type ScopeStatus = 'ok' | 'not-covered';

export interface NormalisedScope {
  readonly status: ScopeStatus;
  readonly scope: Scope;
  readonly notices: ScopeNotice[];
  /** The unavailable field key when exactly one field caused not-covered. */
  readonly field?: string;
  /**
   * Known unavailable field keys requested (config order), kept for the
   * route layer's canonical query URL. Unknown keys are never listed here.
   */
  readonly unavailable: string[];
}

function normaliseKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/**
 * Normalise a raw scope against a taxonomy (field-scope §1 and §12.1):
 * unknown keys dropped silently; a known role adds its owner field; unavailable
 * fields (later or withdrawn) dropped with a notice; selecting every role of a
 * field collapses that field to whole; output is deduplicated in config order.
 *
 * When every requested known field is unavailable the result is `not-covered`
 * (never widened to All); `field` names the field when there is exactly one,
 * and `unavailable` keeps every known unavailable key for canonical routing.
 */
export function normaliseScope(
  scope: Scope,
  taxonomy: Taxonomy = TAXONOMY,
): NormalisedScope {
  const requestedFieldKeys = new Set<string>();
  const rawFields = Array.isArray(scope?.fields) ? scope.fields : [];
  const rawRoles = Array.isArray(scope?.roles) ? scope.roles : [];

  for (const raw of rawFields) {
    const key = normaliseKey(raw);
    if (key !== null && fieldOfKey(key, taxonomy)) {
      requestedFieldKeys.add(key);
    }
  }

  // Invariant: every known role's field is in the requested set, even when
  // that field is unavailable. Role owners are resolved before unavailable
  // fields are discarded (§12.8).
  const knownRolesByKey = new Map<string, Role>();
  for (const raw of rawRoles) {
    const key = normaliseKey(raw);
    if (key === null) continue;
    const role = taxonomy.roles.find((item) => item.key === key);
    if (!role) continue;
    knownRolesByKey.set(role.key, role);
    requestedFieldKeys.add(role.field);
  }

  const liveFieldKeys: string[] = [];
  const unavailableKeys: string[] = [];
  const notices: ScopeNotice[] = [];

  for (const field of taxonomy.fields) {
    if (!requestedFieldKeys.has(field.key)) continue;
    if (field.status === 'live') {
      liveFieldKeys.push(field.key);
    } else {
      unavailableKeys.push(field.key);
      notices.push({
        code: field.status === 'withdrawn' ? 'withdrawn' : 'later',
        field: field.key,
      });
    }
  }

  if (liveFieldKeys.length === 0 && unavailableKeys.length > 0) {
    return {
      status: 'not-covered',
      scope: { fields: [], roles: [] },
      notices,
      ...(unavailableKeys.length === 1 ? { field: unavailableKeys[0] } : {}),
      unavailable: unavailableKeys,
    };
  }

  const liveFieldSet = new Set(liveFieldKeys);
  const selectedRolesByField = new Map<string, Set<string>>();
  for (const fieldKey of liveFieldKeys) {
    selectedRolesByField.set(fieldKey, new Set());
  }
  for (const role of taxonomy.roles) {
    if (!knownRolesByKey.has(role.key)) continue;
    if (!liveFieldSet.has(role.field)) continue;
    selectedRolesByField.get(role.field)?.add(role.key);
  }

  // Every role of a field picked one by one becomes whole: drop its roles.
  for (const fieldKey of liveFieldKeys) {
    const all = rolesOfField(fieldKey, taxonomy);
    const selected = selectedRolesByField.get(fieldKey);
    if (
      all.length > 0 &&
      selected &&
      all.every((role) => selected.has(role.key))
    ) {
      selected.clear();
    }
  }

  const roles: string[] = [];
  for (const role of taxonomy.roles) {
    if (!liveFieldSet.has(role.field)) continue;
    if (selectedRolesByField.get(role.field)?.has(role.key)) {
      roles.push(role.key);
    }
  }

  return {
    status: 'ok',
    scope: {
      fields: liveFieldKeys,
      roles: uniqueStrings(roles),
    },
    notices,
    unavailable: unavailableKeys,
  };
}

/** Derived state of one field: off, whole or narrowed. */
export function fieldState(
  scope: Scope,
  fieldKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): FieldState {
  const field = fieldOfKey(fieldKey, taxonomy);
  if (!field || field.status !== 'live') return 'off';
  const normalised = normaliseScope(scope, taxonomy).scope;
  if (!normalised.fields.includes(fieldKey)) return 'off';
  const narrowed = normalised.roles.some(
    (roleKey) => fieldOfRole(roleKey, taxonomy)?.key === fieldKey,
  );
  return narrowed ? 'narrowed' : 'whole';
}

function roleFieldKey(role: Role): string {
  return role.field;
}

/**
 * Section checkbox transition (§4): unchecked -> whole, mixed -> whole,
 * checked -> off. Unknown or unavailable fields leave the normalised scope
 * unchanged.
 */
export function toggleField(
  scope: Scope,
  fieldKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): Scope {
  const current = normaliseScope(scope, taxonomy).scope;
  const field = fieldOfKey(fieldKey, taxonomy);
  if (!field || field.status !== 'live') return current;

  const state = fieldState(current, fieldKey, taxonomy);
  if (state === 'whole') {
    return normaliseScope(
      {
        fields: current.fields.filter((key) => key !== fieldKey),
        roles: current.roles.filter(
          (roleKey) => fieldOfRole(roleKey, taxonomy)?.key !== fieldKey,
        ),
      },
      taxonomy,
    ).scope;
  }

  // off -> whole; narrowed (mixed) -> whole, dropping this field's roles.
  return normaliseScope(
    {
      fields: [...current.fields, fieldKey],
      roles: current.roles.filter(
        (roleKey) => fieldOfRole(roleKey, taxonomy)?.key !== fieldKey,
      ),
    },
    taxonomy,
  ).scope;
}

/**
 * Role row transition. Checking adds the role and its owner field when absent.
 * Unchecking removes the role; removing the last included role of a field
 * removes the field itself, whether it was narrowed to that role or whole with
 * only one role (§12.3, applied before normalisation). Unchecking one role of
 * a whole field narrows to the rest; checking the last missing role returns the
 * field to whole through normalisation.
 */
export function toggleRole(
  scope: Scope,
  roleKey: string,
  taxonomy: Taxonomy = TAXONOMY,
): Scope {
  const current = normaliseScope(scope, taxonomy).scope;
  const role = taxonomy.roles.find((item) => item.key === roleKey);
  if (!role) return current;
  const field = fieldOfKey(roleFieldKey(role), taxonomy);
  if (!field || field.status !== 'live') return current;

  const state = fieldState(current, field.key, taxonomy);
  const fieldRoles = rolesOfField(field.key, taxonomy).map((item) => item.key);
  const selectedForField = current.roles.filter(
    (key) => fieldOfRole(key, taxonomy)?.key === field.key,
  );
  const included =
    state === 'whole' ? fieldRoles : state === 'narrowed' ? selectedForField : [];
  const otherRoles = current.roles.filter(
    (key) => fieldOfRole(key, taxonomy)?.key !== field.key,
  );

  if (included.includes(role.key)) {
    const remaining = included.filter((key) => key !== role.key);
    if (remaining.length === 0) {
      // Last included child of the field: remove the field before normalising.
      return normaliseScope(
        {
          fields: current.fields.filter((key) => key !== field.key),
          roles: otherRoles,
        },
        taxonomy,
      ).scope;
    }
    return normaliseScope(
      {
        fields: current.fields.includes(field.key)
          ? current.fields
          : [...current.fields, field.key],
        roles: [...otherRoles, ...remaining],
      },
      taxonomy,
    ).scope;
  }

  return normaliseScope(
    {
      fields: current.fields.includes(field.key)
        ? current.fields
        : [...current.fields, field.key],
      roles: [...otherRoles, ...included, role.key],
    },
    taxonomy,
  ).scope;
}

/**
 * Replace the picked fields (palette/multi-select). Fields that stay keep
 * their existing narrowing; newly added fields are whole; removed fields lose
 * their roles. Config order is restored by normalisation.
 */
export function setFields(
  scope: Scope,
  fields: readonly string[],
  taxonomy: Taxonomy = TAXONOMY,
): Scope {
  const current = normaliseScope(scope, taxonomy).scope;
  const requested = new Set(
    fields
      .map(normaliseKey)
      .filter((key): key is string => key !== null),
  );
  const liveRequested = liveFields(taxonomy)
    .map((field) => field.key)
    .filter((key) => requested.has(key));
  const liveSet = new Set(liveRequested);
  const roles = current.roles.filter(
    (roleKey) => {
      const owner = fieldOfRole(roleKey, taxonomy);
      return owner !== undefined && liveSet.has(owner.key);
    },
  );
  return normaliseScope({ fields: liveRequested, roles }, taxonomy).scope;
}

/** Clear role narrowing while keeping the picked fields whole. */
export function clearNarrowing(
  scope: Scope,
  taxonomy: Taxonomy = TAXONOMY,
): Scope {
  const current = normaliseScope(scope, taxonomy).scope;
  return normaliseScope(
    {
      fields: current.fields.filter(
        (key) => fieldOfKey(key, taxonomy)?.status === 'live',
      ),
      roles: [],
    },
    taxonomy,
  ).scope;
}
