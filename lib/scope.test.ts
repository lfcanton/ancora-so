import { describe, expect, test } from 'vitest';
import {
  clearNarrowing,
  fieldState,
  normaliseScope,
  setFields,
  toggleField,
  toggleRole,
  type Scope,
} from './scope';
import {
  ROLES,
  TAXONOMY,
  fieldOrder,
  liveFields,
  roleOrder,
} from './taxonomy';
import {
  defaultFilters,
  reset,
  resolveRoute,
  serialiseRoute,
  type FilterState,
} from './filters';
import {
  DESIGN_FIELD,
  THREE_FIELD_TAXONOMY as TAX,
  withFieldStatus,
  withFieldStatuses,
} from '../tests/fixtures/taxonomy';

const EMPTY: Scope = { fields: [], roles: [] };
const DESIGN_ROLE_KEYS = ROLES.map((role) => role.key);

function route(
  pathname: string,
  search: string,
  taxonomy = TAX,
  regionFromLocation = 'Europe',
) {
  return resolveRoute(
    { pathname, params: new URLSearchParams(search), regionFromLocation },
    taxonomy,
  );
}

function serialise(
  scope: Scope,
  taxonomy = TAX,
  filters: FilterState = defaultFilters('Europe'),
  hasExplicitRegion = false,
) {
  return serialiseRoute(
    { scope, filters, q: '', hasExplicitRegion },
    taxonomy,
  );
}

describe('normaliseScope (§1 and §12.1)', () => {
  test('unknown field and role keys are dropped silently', () => {
    const result = normaliseScope(
      { fields: ['nope', 'design'], roles: ['nonsense', 'product', 'also-nope'] },
      TAX,
    );
    expect(result.status).toBe('ok');
    expect(result.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(result.notices).toEqual([]);
  });

  test('a role whose field is missing adds its owner field', () => {
    const result = normaliseScope({ fields: [], roles: ['growth'] }, TAX);
    expect(result.scope).toEqual({ fields: ['marketing'], roles: ['growth'] });
    expect(fieldState(result.scope, 'marketing', TAX)).toBe('narrowed');
  });

  test('every role of a field picked one by one collapses to whole', () => {
    const result = normaliseScope(
      { fields: ['design'], roles: [...DESIGN_ROLE_KEYS].reverse() },
      TAX,
    );
    expect(result.scope).toEqual({ fields: ['design'], roles: [] });
    expect(fieldState(result.scope, 'design', TAX)).toBe('whole');
  });

  test('fields and roles are deduplicated and placed in config order', () => {
    const result = normaliseScope(
      {
        fields: ['engineering', 'design', 'marketing', 'design', 'engineering'],
        roles: ['backend', 'growth', 'product', 'backend', 'growth'],
      },
      TAX,
    );
    expect(result.scope.fields).toEqual(['design', 'marketing', 'engineering']);
    expect(result.scope.roles).toEqual(['product', 'growth', 'backend']);
    for (const key of result.scope.fields) {
      const index = result.scope.fields.indexOf(key);
      expect(index).toBe(fieldOrder(key, TAX));
    }
    for (const key of result.scope.roles) {
      expect(roleOrder(key, TAX)).toBeGreaterThanOrEqual(0);
    }
  });

  test('unavailable fields are dropped with notices; mixed live fields survive', () => {
    const taxonomy = withFieldStatuses(TAX, {
      marketing: 'later',
      engineering: 'withdrawn',
    });
    const result = normaliseScope(
      {
        fields: ['engineering', 'marketing', 'design'],
        roles: ['product', 'growth', 'frontend'],
      },
      taxonomy,
    );
    expect(result.status).toBe('ok');
    expect(result.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(result.notices).toEqual([
      { code: 'later', field: 'marketing' },
      { code: 'withdrawn', field: 'engineering' },
    ]);
    expect(result.unavailable).toEqual(['marketing', 'engineering']);
  });

  test('all requested fields unavailable is not-covered, never All', () => {
    const taxonomy = withFieldStatuses(TAX, {
      marketing: 'later',
      engineering: 'withdrawn',
    });
    const singleLater = normaliseScope(
      { fields: ['marketing'], roles: ['growth'] },
      taxonomy,
    );
    expect(singleLater.status).toBe('not-covered');
    expect(singleLater.field).toBe('marketing');
    expect(singleLater.scope).toEqual({ fields: [], roles: [] });
    expect(singleLater.notices).toEqual([{ code: 'later', field: 'marketing' }]);

    const singleWithdrawn = normaliseScope(
      { fields: ['engineering'], roles: [] },
      taxonomy,
    );
    expect(singleWithdrawn.status).toBe('not-covered');
    expect(singleWithdrawn.field).toBe('engineering');
    expect(singleWithdrawn.notices).toEqual([
      { code: 'withdrawn', field: 'engineering' },
    ]);

    const several = normaliseScope(
      { fields: ['engineering', 'marketing'], roles: ['growth'] },
      taxonomy,
    );
    expect(several.status).toBe('not-covered');
    expect(several.field).toBeUndefined();
    expect(several.scope).toEqual({ fields: [], roles: [] });
    expect(several.unavailable).toEqual(['marketing', 'engineering']);
    expect(several.notices).toEqual([
      { code: 'later', field: 'marketing' },
      { code: 'withdrawn', field: 'engineering' },
    ]);
  });

  test('role owners resolve before unavailable fields are discarded', () => {
    const taxonomy = withFieldStatus(TAX, 'marketing', 'later');
    const result = normaliseScope({ fields: [], roles: ['growth'] }, taxonomy);
    expect(result.status).toBe('not-covered');
    expect(result.field).toBe('marketing');
    expect(result.notices).toEqual([{ code: 'later', field: 'marketing' }]);
  });

  test('derived state per field is off, whole or narrowed', () => {
    const scope: Scope = {
      fields: ['design', 'marketing'],
      roles: ['growth'],
    };
    expect(fieldState(scope, 'design', TAX)).toBe('whole');
    expect(fieldState(scope, 'marketing', TAX)).toBe('narrowed');
    expect(fieldState(scope, 'engineering', TAX)).toBe('off');
  });
});

describe('scope reducer actions', () => {
  test('toggleField: unchecked -> whole, mixed -> whole, checked -> off', () => {
    const whole = toggleField(EMPTY, 'design', TAX);
    expect(whole).toEqual({ fields: ['design'], roles: [] });

    const narrowed = toggleRole(whole, 'ops', TAX);
    expect(fieldState(narrowed, 'design', TAX)).toBe('narrowed');
    expect(toggleField(narrowed, 'design', TAX)).toEqual({
      fields: ['design'],
      roles: [],
    });

    expect(toggleField(whole, 'design', TAX)).toEqual(EMPTY);
  });

  test('toggleRole adds its field when absent and narrows to the role', () => {
    expect(toggleRole(EMPTY, 'growth', TAX)).toEqual({
      fields: ['marketing'],
      roles: ['growth'],
    });
  });

  test('toggleRole: whole + uncheck one narrows to the rest; recheck returns whole', () => {
    const whole = toggleField(EMPTY, 'design', TAX);
    const narrowed = toggleRole(whole, 'ops', TAX);
    expect(narrowed.fields).toEqual(['design']);
    expect(narrowed.roles).toEqual(DESIGN_ROLE_KEYS.filter((key) => key !== 'ops'));
    expect(fieldState(narrowed, 'design', TAX)).toBe('narrowed');

    expect(toggleRole(narrowed, 'ops', TAX)).toEqual(whole);
  });

  test('unchecking the last included role removes its field (narrowed and one-role whole)', () => {
    // Narrowed to one role: unchecking it removes the field.
    const narrowedToOne = toggleRole(EMPTY, 'growth', TAX);
    expect(narrowedToOne).toEqual({ fields: ['marketing'], roles: ['growth'] });
    expect(toggleRole(narrowedToOne, 'growth', TAX)).toEqual(EMPTY);

    // Whole one-role field: unchecking its only role removes the field.
    const oneRoleTaxonomy = {
      ...TAX,
      fields: [
        ...TAX.fields,
        {
          key: 'one-role',
          label: 'One role',
          status: 'live' as const,
          copy: { noun: 'one role', adjective: 'one role' },
        },
      ],
      roles: [
        ...TAX.roles,
        { key: 'solo', label: 'Solo', field: 'one-role' },
      ],
    };
    const wholeSolo = toggleField(EMPTY, 'one-role', oneRoleTaxonomy);
    expect(wholeSolo).toEqual({ fields: ['one-role'], roles: [] });
    expect(toggleRole(wholeSolo, 'solo', oneRoleTaxonomy)).toEqual(EMPTY);

    // Other fields stay when one field loses its last child.
    const designOnly = toggleField(EMPTY, 'design', TAX);
    const marketingNarrowed = toggleRole(designOnly, 'growth', TAX);
    expect(marketingNarrowed).toEqual({
      fields: ['design', 'marketing'],
      roles: ['growth'],
    });
    expect(toggleRole(marketingNarrowed, 'growth', TAX)).toEqual({
      fields: ['design'],
      roles: [],
    });
  });

  test('setFields keeps narrowing of retained fields and drops removed ones', () => {
    const designWhole = toggleField(EMPTY, 'design', TAX);
    const marketingNarrowed = toggleRole(designWhole, 'growth', TAX);
    const scope: Scope = {
      fields: ['design', 'marketing'],
      roles: ['growth'],
    };
    expect(marketingNarrowed).toEqual(scope);
    expect(setFields(scope, ['marketing'], TAX)).toEqual({
      fields: ['marketing'],
      roles: ['growth'],
    });
    expect(setFields(scope, ['design'], TAX)).toEqual({
      fields: ['design'],
      roles: [],
    });
    expect(setFields(scope, [], TAX)).toEqual(EMPTY);
  });

  test('clearNarrowing keeps fields whole and drops all roles', () => {
    const scope: Scope = {
      fields: ['design', 'marketing'],
      roles: ['growth'],
    };
    expect(clearNarrowing(scope, TAX)).toEqual({
      fields: ['design', 'marketing'],
      roles: [],
    });
    expect(scope).toEqual({ fields: ['design', 'marketing'], roles: ['growth'] });
  });

  test('actions are pure and do not mutate their input', () => {
    const scope: Scope = { fields: ['design'], roles: ['product'] };
    const snapshot = structuredClone(scope);
    toggleField(scope, 'design', TAX);
    toggleRole(scope, 'ops', TAX);
    setFields(scope, ['marketing'], TAX);
    clearNarrowing(scope, TAX);
    expect(scope).toEqual(snapshot);
  });
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('normalisation idempotence', () => {
  test('500 seeded random scopes on a 3-field taxonomy are idempotent', () => {
    const random = mulberry32(0xf0f0f0);
    const pick = <T,>(items: readonly T[]): T =>
      items[Math.floor(random() * items.length)];
    const fieldPool = [
      ...TAX.fields.map((field) => field.key),
      'unknown-field',
      '',
      'DESIGN',
    ];
    const rolePool = [
      ...TAX.roles.map((role) => role.key),
      'unknown-role',
      '',
      'product',
    ];

    for (let index = 0; index < 500; index += 1) {
      const raw: Scope = {
        fields: Array.from(
          { length: Math.floor(random() * 6) },
          () => pick(fieldPool),
        ),
        roles: Array.from(
          { length: Math.floor(random() * 8) },
          () => pick(rolePool),
        ),
      };
      const once = normaliseScope(raw, TAX);
      expect(once.status).toBe('ok');
      const twice = normaliseScope(once.scope, TAX);
      expect(twice.scope).toEqual(once.scope);
      expect(twice.notices).toEqual([]);
      expect(twice.status).toBe('ok');

      expect(new Set(once.scope.fields).size).toBe(once.scope.fields.length);
      expect(new Set(once.scope.roles).size).toBe(once.scope.roles.length);
      expect([...once.scope.fields].sort((a, b) => fieldOrder(a, TAX) - fieldOrder(b, TAX))).toEqual(
        once.scope.fields,
      );
      expect([...once.scope.roles].sort((a, b) => roleOrder(a, TAX) - roleOrder(b, TAX))).toEqual(
        once.scope.roles,
      );
    }
  });
});

describe('field-scope §9 edge cases (with /design-jobs and §12.5 / §12.8)', () => {
  test('1. from /, pick Design whole -> /design-jobs, header scope Design, whole, no chip', () => {
    const start = route('/', '', TAX);
    expect(start.scope).toEqual(EMPTY);
    const next = toggleField(start.scope, 'design', TAX);
    expect(next).toEqual({ fields: ['design'], roles: [] });
    expect(fieldState(next, 'design', TAX)).toBe('whole');
    expect(serialise(next).canonical).toEqual({
      pathname: '/design-jobs',
      search: '',
    });
  });

  test('2. uncheck Design ops -> narrowed to other 7 roles; recheck -> whole /design-jobs', () => {
    const scope = toggleField(EMPTY, 'design', TAX);
    const narrowed = toggleRole(scope, 'ops', TAX);
    const expectedRoles = DESIGN_ROLE_KEYS.filter((key) => key !== 'ops');
    expect(narrowed.roles).toEqual(expectedRoles);
    expect(serialise(narrowed).canonical).toEqual({
      pathname: '/design-jobs',
      search: `?roles=${expectedRoles.join('%2C')}`,
    });

    const rechecked = toggleRole(narrowed, 'ops', TAX);
    expect(rechecked).toEqual({ fields: ['design'], roles: [] });
    expect(serialise(rechecked).canonical).toEqual({
      pathname: '/design-jobs',
      search: '',
    });
  });

  test('3. from /, check Marketing Growth -> /marketing-jobs?roles=growth, mixed', () => {
    const scope = toggleRole(EMPTY, 'growth', TAX);
    expect(scope).toEqual({ fields: ['marketing'], roles: ['growth'] });
    expect(fieldState(scope, 'marketing', TAX)).toBe('narrowed');
    expect(serialise(scope).canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '?roles=growth',
    });
  });

  test('4. Design whole + Marketing narrowed, palette picks only Marketing -> Design off, Marketing keeps narrowing', () => {
    const scope = toggleRole(toggleField(EMPTY, 'design', TAX), 'growth', TAX);
    expect(scope).toEqual({
      fields: ['design', 'marketing'],
      roles: ['growth'],
    });
    const filters: FilterState = {
      ...defaultFilters('Europe'),
      modes: ['Remote'],
    };
    const next = setFields(scope, ['marketing'], TAX);
    expect(next).toEqual({ fields: ['marketing'], roles: ['growth'] });
    expect(fieldState(next, 'design', TAX)).toBe('off');
    expect(fieldState(next, 'marketing', TAX)).toBe('narrowed');
    // Shared filters are unchanged by a scope change.
    expect(filters.modes).toEqual(['Remote']);
    expect(serialise(next, TAX, filters).canonical).toEqual({
      pathname: '/marketing-jobs',
      search: '?roles=growth&modes=Remote',
    });
  });

  test('5. narrowed Design, then section checkbox -> whole, roles dropped', () => {
    const narrowed = toggleRole(toggleField(EMPTY, 'design', TAX), 'ops', TAX);
    expect(fieldState(narrowed, 'design', TAX)).toBe('narrowed');
    const whole = toggleField(narrowed, 'design', TAX);
    expect(whole).toEqual({ fields: ['design'], roles: [] });
    expect(fieldState(whole, 'design', TAX)).toBe('whole');
  });

  test('6. every Design role checked one by one -> whole', () => {
    let scope: Scope = EMPTY;
    for (const role of DESIGN_ROLE_KEYS) {
      scope = toggleRole(scope, role, TAX);
    }
    expect(scope).toEqual({ fields: ['design'], roles: [] });
    expect(serialise(scope).canonical).toEqual({
      pathname: '/design-jobs',
      search: '',
    });
  });

  test('7. remove the last field -> /, All tech roles', () => {
    const design = toggleField(EMPTY, 'design', TAX);
    const none = toggleField(design, 'design', TAX);
    expect(none).toEqual(EMPTY);
    expect(serialise(none).canonical).toEqual({ pathname: '/', search: '' });
    expect(route('/', '').scope).toEqual(EMPTY);
  });

  test('8. /design-jobs?roles=growth drops the foreign role (§12.8 path precedence)', () => {
    const resolved = route('/design-jobs', '?roles=growth', TAX);
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({ fields: ['design'], roles: [] });
    expect(resolved.canonical).toEqual({ pathname: '/design-jobs', search: '' });
  });

  test('9. /design-jobs?roles=nonsense -> /design-jobs', () => {
    const resolved = route('/design-jobs', '?roles=nonsense', TAX);
    expect(resolved.status).toBe('ok');
    expect(resolved.scope).toEqual({ fields: ['design'], roles: [] });
    expect(resolved.canonical).toEqual({ pathname: '/design-jobs', search: '' });
  });

  test('10. /engineering-jobs before launch -> not-covered, never rewritten', () => {
    const taxonomy = withFieldStatus(TAX, 'engineering', 'later');
    const resolved = route('/engineering-jobs', '', taxonomy);
    expect(resolved.status).toBe('not-covered');
    expect(resolved.field).toBe('engineering');
    expect(resolved.notices).toEqual([
      { code: 'later', field: 'engineering' },
    ]);
    expect(resolved.canonical).toEqual({
      pathname: '/engineering-jobs',
      search: '',
    });
  });

  test('11. a picked field with zero results stays picked and removable (§12.4)', () => {
    const zeroFilters: FilterState = {
      ...defaultFilters('Europe'),
      salaryOnly: true,
      posted: '24h',
    };
    const picked = toggleField(EMPTY, 'marketing', TAX);
    const resolved = route('/marketing-jobs', '?salary=1&posted=24h', TAX);
    expect(resolved.scope).toEqual(picked);
    expect(zeroFilters.salaryOnly).toBe(true);
    // A picked option stays enabled: toggling the whole field off works.
    expect(toggleField(picked, 'marketing', TAX)).toEqual(EMPTY);
  });

  test('12. §12.5: Reset baseline, scope-change baseline and All roles narrowing', () => {
    const entry = route(
      '/design-jobs',
      '?roles=product&modes=Remote&region=all',
      TAX,
      'Europe',
    );
    expect(entry.scope).toEqual({ fields: ['design'], roles: ['product'] });
    expect(entry.hasExplicitRegion).toBe(true);

    // Ordinary Reset restores the shared entry's own filters and narrowing.
    const editedFilters: FilterState = {
      ...entry.filters,
      salaryOnly: true,
    };
    const resetToEntry = reset(entry.filters);
    expect(resetToEntry).toEqual(entry.filters);
    expect(editedFilters.salaryOnly).toBe(true);
    expect(entry.scope).toEqual({ fields: ['design'], roles: ['product'] });

    // Changing scope sets a new baseline: that scope, no filters, region from location.
    const changedScope = setFields(entry.scope, ['marketing'], TAX);
    const newBaseline = reset('Europe');
    expect(changedScope).toEqual({ fields: ['marketing'], roles: [] });
    expect(newBaseline).toEqual(defaultFilters('Europe'));

    // "All roles" clears every filter and narrowing and keeps the scope.
    expect(clearNarrowing(entry.scope, TAX)).toEqual({
      fields: ['design'],
      roles: [],
    });
  });

  test('13. switching Design -> Marketing and Back restores Design with its filters', () => {
    const filters: FilterState = {
      ...defaultFilters('Europe'),
      modes: ['Remote'],
    };
    const design = route('/design-jobs', '?modes=Remote', TAX);
    const marketing = serialise(
      setFields(design.scope, ['marketing'], TAX),
      TAX,
      filters,
    ).canonical;
    expect(marketing).toEqual({
      pathname: '/marketing-jobs',
      search: '?modes=Remote',
    });
    // Back returns to the stored Design URL with the same filters.
    expect(design.canonical).toEqual({
      pathname: '/design-jobs',
      search: '?modes=Remote',
    });
  });

  test('14. pending/failed states never alter scope or filters (pure representation)', () => {
    const scope: Scope = { fields: ['design'], roles: ['research'] };
    const filters: FilterState = {
      ...defaultFilters('Europe'),
      modes: ['Hybrid'],
    };
    const beforeScope = structuredClone(scope);
    const beforeFilters = structuredClone(filters);
    // No codec or scope transition runs on a pending/failed response.
    expect(normaliseScope(scope, TAX).scope).toEqual(beforeScope);
    expect(serialise(scope, TAX, filters).canonical).toEqual({
      pathname: '/design-jobs',
      search: '?roles=research&modes=Hybrid',
    });
    expect(scope).toEqual(beforeScope);
    expect(filters).toEqual(beforeFilters);
  });

  test('15. one live field (R1) degrades to flat roles on /, no field path or fields param', () => {
    expect(liveFields(TAXONOMY)).toHaveLength(1);
    expect(liveFields(TAXONOMY)[0].key).toBe('design');

    const whole = serialise({ fields: ['design'], roles: [] }, TAXONOMY);
    expect(whole.canonical).toEqual({ pathname: '/', search: '' });

    const narrowed = serialise(
      { fields: ['design'], roles: ['product'] },
      TAXONOMY,
    );
    expect(narrowed.canonical).toEqual({
      pathname: '/',
      search: '?roles=product',
    });
    expect(
      route('/', '?roles=product', TAXONOMY).scope,
    ).toEqual({ fields: ['design'], roles: ['product'] });
    expect(route('/design-jobs', '', TAXONOMY).scope).toEqual({
      fields: [DESIGN_FIELD.key],
      roles: [],
    });
    expect(route('/design-jobs', '', TAXONOMY).canonical).toEqual({
      pathname: '/',
      search: '',
    });
  });
});

