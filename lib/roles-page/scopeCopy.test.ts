import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { TAXONOMY, liveFields, rolesOfField } from '../taxonomy';
import {
  THREE_FIELD_TAXONOMY,
  withFieldStatuses,
} from '../../tests/fixtures/taxonomy';
import { scopeCopy } from './scopeCopy';

const folder = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(full));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      files.push(full);
    }
  }
  return files;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('scopeCopy', () => {
  test('a single live field names itself and takes all role words from the taxonomy', () => {
    const field = liveFields(TAXONOMY)[0];
    const fieldRoles = rolesOfField(field.key, TAXONOMY);
    const copy = scopeCopy({ fields: [], roles: [] });
    expect(copy.h1).toBe(`${field.label} roles`);
    expect(copy.title).toBe(`${field.label} roles · Job Board`);
    expect(copy.alertLabel).toBe(field.copy.noun);
    expect(copy.subline).toContain(field.label.toLowerCase());
    expect(copy.emptyTitle).toBe('No roles match');
    expect(copy.emptyDescription).toContain(field.label.toLowerCase());

    const whole = scopeCopy({ fields: [field.key], roles: [] });
    expect(whole.h1).toBe(copy.h1);
    expect(whole.alertLabel).toBe(copy.alertLabel);

    expect(copy.askRoleWords).toContain(field.label.toLowerCase());
    expect(copy.askRoleWords).toContain(field.key);
    for (const role of fieldRoles) {
      expect(copy.askRoleWords).toContain(role.label.toLowerCase());
      expect(copy.askRoleWords).toContain(role.key);
      for (const alias of role.aliases ?? []) {
        expect(copy.askRoleWords).toContain(alias.toLowerCase());
      }
    }
    expect(new Set(copy.askRoleWords).size).toBe(copy.askRoleWords.length);
  });

  test('a narrowed scope names its roles', () => {
    const field = liveFields(TAXONOMY)[0];
    const role = rolesOfField(field.key, TAXONOMY)[0];
    const copy = scopeCopy({ fields: [field.key], roles: [role.key] });
    expect(copy.h1).toBe(`${role.label} roles`);
    expect(copy.title).toBe(`${role.label} roles · Job Board`);
    expect(copy.alertLabel).toBe(field.copy.noun);
    expect(copy.subline).toContain(role.label.toLowerCase());
    expect(copy.emptyDescription).toContain(role.label.toLowerCase());
    expect(copy.askRoleWords).toContain(role.label.toLowerCase());
  });

  test('several live fields name themselves; no field picked means all tech roles', () => {
    const taxonomy = THREE_FIELD_TAXONOMY;
    const fields = taxonomy.fields;
    const all = scopeCopy({ fields: [], roles: [] }, taxonomy);
    expect(all.h1).toBe('All tech roles');
    expect(all.title).toBe('All tech roles · Job Board');
    expect(all.alertLabel).toBe('tech');
    expect(all.subline).toContain('tech');
    expect(all.emptyDescription).toContain('tech');
    for (const field of fields) {
      expect(all.askRoleWords).toContain(field.label.toLowerCase());
    }

    const pair = scopeCopy(
      { fields: [fields[1].key, fields[0].key], roles: [] },
      taxonomy,
    );
    expect(pair.h1).toBe(`${fields[0].label} + ${fields[1].label} roles`);
    expect(pair.title).toBe(
      `${fields[0].label} + ${fields[1].label} roles · Job Board`,
    );
    expect(pair.alertLabel).toBe(
      `${fields[0].copy.noun} and ${fields[1].copy.noun}`,
    );
    expect(pair.subline).toContain(
      `${fields[0].label.toLowerCase()} and ${fields[1].label.toLowerCase()}`,
    );
    for (const role of rolesOfField(fields[0].key, taxonomy)) {
      expect(pair.askRoleWords).toContain(role.label.toLowerCase());
    }
    for (const role of rolesOfField(fields[1].key, taxonomy)) {
      expect(pair.askRoleWords).toContain(role.label.toLowerCase());
    }
    const thirdFieldRole = rolesOfField(fields[2].key, taxonomy)[0];
    expect(pair.askRoleWords).not.toContain(thirdFieldRole.label.toLowerCase());
  });

  test('several fields and narrowed roles name the roles in config order', () => {
    const taxonomy = THREE_FIELD_TAXONOMY;
    const fields = taxonomy.fields;
    const roleA = taxonomy.roles[0];
    const roleB = taxonomy.roles[taxonomy.roles.length - 1];
    const copy = scopeCopy(
      {
        fields: [fields[0].key, fields[1].key, fields[2].key],
        roles: [roleB.key, roleA.key],
      },
      taxonomy,
    );
    expect(copy.h1).toBe(`${roleA.label} + ${roleB.label} roles`);
    expect(copy.subline).toContain(
      `${roleA.label.toLowerCase()} and ${roleB.label.toLowerCase()}`,
    );
    expect(copy.askRoleWords).toContain(roleA.label.toLowerCase());
    expect(copy.askRoleWords).toContain(roleB.label.toLowerCase());
  });

  test('a scope naming only later or withdrawn fields returns neutral not-covered copy, never " roles"', () => {
    const [firstField, secondField, thirdField] = THREE_FIELD_TAXONOMY.fields;
    const onlyLater = withFieldStatuses(THREE_FIELD_TAXONOMY, {
      [secondField.key]: 'later',
    });
    const laterCopy = scopeCopy(
      { fields: [secondField.key], roles: [] },
      onlyLater,
    );
    expect(laterCopy.h1).toBe('Not covered yet');
    expect(laterCopy.title).toBe('Not covered yet · Job Board');
    expect(laterCopy.h1).not.toContain(' roles');
    expect(laterCopy.subline).not.toMatch(/\broles\b/);
    expect(laterCopy.emptyDescription).not.toMatch(/\broles\b/);
    expect(laterCopy.askRoleWords).toEqual([]);

    const onlyWithdrawn = withFieldStatuses(THREE_FIELD_TAXONOMY, {
      [thirdField.key]: 'withdrawn',
    });
    const withdrawnCopy = scopeCopy(
      { fields: [thirdField.key], roles: [] },
      onlyWithdrawn,
    );
    expect(withdrawnCopy.h1).toBe('Not covered yet');
    expect(withdrawnCopy.title).toBe('Not covered yet · Job Board');

    const noneLive = withFieldStatuses(THREE_FIELD_TAXONOMY, {
      [firstField.key]: 'withdrawn',
      [secondField.key]: 'later',
      [thirdField.key]: 'withdrawn',
    });
    const emptyCopy = scopeCopy({ fields: [], roles: [] }, noneLive);
    expect(emptyCopy.h1).toBe('Not covered yet');
    expect(emptyCopy.title).toBe('Not covered yet · Job Board');
  });

  test('grep: no taxonomy key or label appears as a literal in lib/roles-page', () => {
    const forbidden = [
      ...TAXONOMY.fields.flatMap((field) => [field.key, field.label]),
      ...TAXONOMY.roles.flatMap((role) => [role.key, role.label]),
    ];
    const files = sourceFiles(folder);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const token of forbidden) {
        const pattern = new RegExp(
          `(?<![A-Za-z0-9])${escapeRegExp(token)}(?![A-Za-z0-9])`,
          'i',
        );
        expect(
          pattern.test(text),
          `${relative(folder, file)} contains a taxonomy literal`,
        ).toBe(false);
      }
    }
  });
});
