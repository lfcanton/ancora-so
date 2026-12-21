/**
 * Scope-derived copy (row W3a1, field-scope §7 / R1).
 *
 * Every visible word comes from the scope and the taxonomy: no field or role
 * word is written here. A single live field names itself; several fields or
 * narrowed roles name themselves in config order.
 */
import { normaliseScope, type Scope } from '../scope';
import { SITE_NAME } from '../site';
import {
  TAXONOMY,
  liveFields,
  rolesOfField,
  type Field,
  type Role,
  type Taxonomy,
} from '../taxonomy';

export interface ScopeCopy {
  title: string;
  h1: string;
  subline: string;
  emptyTitle: string;
  emptyDescription: string;
  alertLabel: string;
  askRoleWords: string[];
}

function notCoveredCopy(): ScopeCopy {
  return {
    title: `Not covered yet · ${SITE_NAME}`,
    h1: 'Not covered yet',
    subline: 'This field is not covered yet. Try another field.',
    emptyTitle: 'Not covered yet',
    emptyDescription: 'This field is not covered yet.',
    alertLabel: 'tech',
    askRoleWords: [],
  };
}

function orderedScope(scope: Scope, taxonomy: Taxonomy): {
  fields: Field[];
  roles: Role[];
  allLive: boolean;
  narrowed: boolean;
  notCovered: boolean;
} | null {
  const normalised = normaliseScope(scope, taxonomy);
  const live = liveFields(taxonomy);
  if (normalised.status === 'not-covered' || live.length === 0) return null;
  const scopeValue = normalised.scope;
  const allLive = scopeValue.fields.length === 0 && live.length > 1;
  const fields =
    scopeValue.fields.length > 0
      ? live.filter((field) => scopeValue.fields.includes(field.key))
      : live;
  const narrowed = scopeValue.roles.length > 0;
  const roles = narrowed
    ? taxonomy.roles.filter((role) => scopeValue.roles.includes(role.key))
    : fields.flatMap((field) => rolesOfField(field.key, taxonomy));
  return { fields, roles, allLive, narrowed, notCovered: false };
}

function uniqueWords(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const value of values) {
    const clean = value.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    words.push(clean);
  }
  return words;
}

export function scopeCopy(
  scope: Scope,
  taxonomy: Taxonomy = TAXONOMY,
): ScopeCopy {
  const ordered = orderedScope(scope, taxonomy);
  if (ordered === null) return notCoveredCopy();
  const { fields, roles, allLive, narrowed } = ordered;

  const fieldLead = fields.map((field) => field.label).join(' + ');
  const roleLead = roles.map((role) => role.label).join(' + ');
  const h1 =
    allLive && !narrowed
      ? 'All tech roles'
      : narrowed
        ? `${roleLead} roles`
        : `${fieldLead} roles`;

  const descriptor = allLive
    ? 'tech'
    : narrowed
      ? roles.map((role) => role.label).join(' and ').toLowerCase()
      : fields.map((field) => field.label).join(' and ').toLowerCase();

  const alertLabel = allLive
    ? 'tech'
    : fields.map((field) => field.copy.noun).join(' and ');

  const askRoleWords = uniqueWords([
    ...fields.flatMap((field) => [
      field.label,
      field.copy.noun,
      field.copy.adjective,
      field.key,
    ]),
    ...roles.flatMap((role) => [
      role.label,
      role.key,
      ...(role.aliases ?? []),
    ]),
  ]);

  return {
    title: `${h1} · ${SITE_NAME}`,
    h1,
    subline: `Every ${descriptor} role from the companies we follow, checked at the source in the last 8 hours.`,
    emptyTitle: 'No roles match',
    emptyDescription: `No ${descriptor} roles match these filters. Try a wider search.`,
    alertLabel,
    askRoleWords,
  };
}
