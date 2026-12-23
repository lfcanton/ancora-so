/**
 * Rule-table tests (row D10a): every rule row has a positive and a negative case, generated from the table
 * (a rule added without a case fails here), plus the structure of the tables and their link to `lib/taxonomy.ts`.
 */
import { describe, expect, test } from 'vitest';
import { ROLES, TAXONOMY, type Taxonomy } from '../../lib/taxonomy.ts';
import { classifyRole, compileRule, matchRules } from './classify.ts';
import { BARE_DESIGNER_WORDS } from './normalisationData.ts';
import { GENERIC_ROLES, PRECEDENCE, ROLE_PRIORITY } from './precedence.ts';
import { aliasRows, ALIAS_DEMOTIONS } from './rules/aliases.ts';
import { buildRules, RULES } from './rules/index.ts';
import { uncoveredRoles, unknownRoles } from './coverage.ts';
import { AMBIGUOUS, EXCLUDE, LANGUAGES, NAMED_LANGUAGES } from './types.ts';

const input = (titleRaw: string, departmentRaw: string | null = null, teamRaw: string | null = null) => ({ titleRaw, departmentRaw, teamRaw });
const isInclude = (role: string) => role !== EXCLUDE && role !== AMBIGUOUS;

describe('every rule row has a positive and a negative case (decision 3, test a)', () => {
  test.each(RULES.map((row) => [row.id, row] as const))('%s', (_id, row) => {
    expect(row.yes.length, `${row.id} needs at least one \`yes\` title`).toBeGreaterThan(0);
    for (const title of row.yes) expect(matchRules(title), `${row.id} must fire on "${title}"`).toContain(row.id);
    // The default negative glues `x` before the first positive: a boundary check. Give an explicit `no` when that is not a meaningful negative.
    const negatives = row.no ?? [`x${row.yes[0]}`];
    expect(negatives.length).toBeGreaterThan(0);
    for (const title of negatives) expect(matchRules(title), `${row.id} must NOT fire on "${title}"`).not.toContain(row.id);
  });
});

describe('structure of the rule tables', () => {
  test('ids are unique and well formed', () => {
    const ids = RULES.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]{2}-[a-z0-9]+-[a-z0-9-]+$/);
  });

  test('every language has include, exclude and ambiguous rules (xx: no include rule)', () => {
    for (const language of NAMED_LANGUAGES) {
      const rows = RULES.filter((row) => row.language === language);
      expect(rows.some((row) => isInclude(row.role)), `${language} include`).toBe(true);
      expect(rows.some((row) => row.role === EXCLUDE), `${language} exclude`).toBe(true);
      expect(rows.some((row) => row.role === AMBIGUOUS), `${language} ambiguous`).toBe(true);
    }
    // xx: design stems (ambiguous) and the engineers of other scripts (exclude); never an include row.
    expect(RULES.filter((row) => row.language === 'xx').every((row) => row.role === AMBIGUOUS || row.role === EXCLUDE)).toBe(true);
    expect(RULES.every((row) => (LANGUAGES as readonly string[]).includes(row.language))).toBe(true);
  });

  test('every named language has a row for each non-design head and for physical evidence (D10a-1, D10a-2)', () => {
    const groups = ['quality', 'analytics', 'people', 'assistant', 'customer', 'education', 'study', 'records', 'physical-evidence'];
    for (const language of NAMED_LANGUAGES) {
      const present = new Set(RULES.filter((row) => row.language === language && row.role === EXCLUDE).map((row) => row.group));
      for (const group of groups) expect(present.has(group), `${language} needs an exclude row in the group ${group}`).toBe(true);
      expect(present.has('engineering'), `${language} engineering`).toBe(true);
    }
  });

  test('every pattern compiles, and none matches nothing at all (a stray `|` would match everywhere)', () => {
    for (const row of RULES) {
      const re = compileRule(row);
      for (const empty of ['', ' ', '   ', '!!!', 'a', 'x y z']) expect(re.test(empty), `${row.id} on ${JSON.stringify(empty)}`).toBe(false);
    }
  });

  test('an include row has no group, an exclude row has one, and only include rows are `loose`', () => {
    for (const row of RULES) {
      if (row.role === EXCLUDE) expect(row.group, row.id).toBeTruthy();
      else expect(row.group, row.id).toBeUndefined();
      if (row.loose) expect(isInclude(row.role), row.id).toBe(true);
    }
  });

  test('every precedence row names exclude groups and roles that exist', () => {
    const groups = new Set(RULES.filter((row) => row.role === EXCLUDE).map((row) => row.group));
    for (const row of PRECEDENCE) {
      for (const group of row.groups) expect(groups.has(group), `${row.id}: group ${group}`).toBe(true);
      if (row.roles !== 'any') for (const role of row.roles) expect(ROLES.map((item) => item.key), `${row.id}: role ${role}`).toContain(role);
    }
    expect(new Set(PRECEDENCE.map((row) => row.id)).size).toBe(PRECEDENCE.length);
  });
});

describe('neutrality: roles come from lib/taxonomy.ts only (test g)', () => {
  test('every role key in the rule tables exists in ROLES, and the other way round', () => {
    expect(unknownRoles()).toEqual([]);
    expect(uncoveredRoles()).toEqual([]);
  });

  test('a role added to the taxonomy with no rule is reported as `uncovered`; a rule naming a missing role as unknown', () => {
    const extended: Taxonomy = { ...TAXONOMY, roles: [...TAXONOMY.roles, { key: 'strategy', label: 'Strategy', field: 'design' }] };
    expect(uncoveredRoles(extended)).toEqual(['strategy']);
    const trimmed: Taxonomy = { ...TAXONOMY, roles: TAXONOMY.roles.filter((role) => role.key !== 'ops') };
    expect(unknownRoles(trimmed)).toEqual(['ops']);
  });

  test('the role priority lists every role of the taxonomy exactly once; the generic roles are among them', () => {
    expect([...ROLE_PRIORITY].sort()).toEqual(ROLES.map((role) => role.key).sort());
    expect(new Set(ROLE_PRIORITY).size).toBe(ROLE_PRIORITY.length);
    for (const role of GENERIC_ROLES) expect(ROLE_PRIORITY).toContain(role);
  });

  test('an alias row exists for every taxonomy alias that is not demoted, and the demotions are real aliases', () => {
    const aliases = ROLES.flatMap((role) => role.aliases ?? []);
    for (const demoted of Object.keys(ALIAS_DEMOTIONS)) expect(aliases, `demotion ${demoted}`).toContain(demoted);
    for (const role of ROLES) {
      for (const alias of role.aliases ?? []) {
        const result = classifyRole(input(alias));
        if (alias in ALIAS_DEMOTIONS) {
          expect(result.decision, `${alias} is demoted`).toBe('uncertain');
        } else {
          expect(result.role, `alias ${alias}`).toBe(role.key);
          expect(result.decision).toBe('in_scope');
          expect(result.confidence).toBe(0.95);
        }
      }
    }
  });

  test('aliasRows follows an injected taxonomy (adding an alias adds a rule)', () => {
    const extended: Taxonomy = { ...TAXONOMY, roles: [{ key: 'product', label: 'Product', field: 'design', aliases: ['product wizard'] }] };
    expect(aliasRows(extended).map((row) => row.pattern)).toEqual(['product wizard']);
    expect(buildRules(extended).length).toBe(RULES.length - aliasRows().length + 1);
  });

  test('every bare designer word is uncertain alone and raised by a department that names one role', () => {
    for (const word of BARE_DESIGNER_WORDS) {
      expect(classifyRole(input(word)).decision, word).toBe('uncertain');
      const raised = classifyRole(input(word, 'Design Systems'));
      expect(raised.role, word).toBe('systems');
      expect(raised.confidence).toBe(0.85);
    }
  });
});
