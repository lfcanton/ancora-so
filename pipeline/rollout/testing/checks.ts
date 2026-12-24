/**
 * The CHECK constraints of `classifications`, as a pure function over the mapper's row (row D10c). Built from the SCHEMA's own exported lists
 * (`db/schema/classifications.ts`), never from copies, so a list that changes in the schema changes this checker. The REAL INSERT of the same
 * rows into a real PostgreSQL is in `sweep.db.test.ts`; this function is what lets the property test run over thousands of rows without one.
 * Test support only.
 */
import { CLASS_STATUSES, SALARY_PERIODS, SENIORITIES, TRACKS, WORK_MODES } from '../../../db/schema/classifications.ts';
import { ROLES } from '../../../lib/taxonomy.ts';
import { FIELD_POLICY_FIELDS } from '../fieldPolicy.ts';
import type { ClassificationRow } from '../toClassification.ts';

const isHash = (value: unknown): boolean => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** What is wrong with a row, in words; empty when it would satisfy every CHECK and foreign key of `classifications`. */
export function checkProblems(row: ClassificationRow): string[] {
  const problems: string[] = [];
  if (!isHash(row.inputHash)) problems.push('input_hash');
  if (!(CLASS_STATUSES as readonly string[]).includes(row.status)) problems.push('status');
  if ((row.roleFamily === null) !== (row.role === null)) problems.push('role pair');
  if ((row.status === 'classified') !== (row.role !== null)) problems.push('status/role');
  if (row.roleConfidence !== null && !(row.roleConfidence >= 0 && row.roleConfidence <= 1)) problems.push('role_confidence range');
  // The mapper's own rule: a classified row carries the rules' confidence (at least 0.8), a pending row none.
  if (row.status === 'pending' && row.roleConfidence !== null) problems.push('pending row stores a role confidence');
  if (row.status === 'classified' && (row.roleConfidence === null || row.roleConfidence < 0.8)) problems.push('classified row without a confidence of at least 0.8');
  if (row.role !== null && !ROLES.some((role) => role.key === row.role && role.field === row.roleFamily)) problems.push(`role ${row.roleFamily}/${row.role} is not in the taxonomy`);
  if (!(TRACKS as readonly string[]).includes(row.track)) problems.push('track');
  if (row.seniority !== null && !(SENIORITIES as readonly string[]).includes(row.seniority)) problems.push('seniority');
  if (row.workMode !== null && !(WORK_MODES as readonly string[]).includes(row.workMode)) problems.push('work_mode');
  if (row.salaryPeriod !== null && !(SALARY_PERIODS as readonly string[]).includes(row.salaryPeriod)) problems.push('salary_period');
  if (row.salaryCurrency !== null && !/^[A-Z]{3}$/.test(row.salaryCurrency)) problems.push('salary_currency');
  if ((row.salaryMin !== null && row.salaryMin < 0) || (row.salaryMax !== null && row.salaryMax < (row.salaryMin ?? 0))) problems.push('salary range');
  for (const amount of [row.salaryMin, row.salaryMax]) if (amount !== null && (!Number.isInteger(amount) || amount > 2_147_483_647)) problems.push('salary amount is not an int4');
  // The salary columns come together or not at all.
  const salaryColumns = [row.salaryMin !== null || row.salaryMax !== null, row.salaryCurrency !== null, row.salaryPeriod !== null];
  if (new Set(salaryColumns).size > 1) problems.push('salary columns are only partly filled');
  if (row.costUsd !== 0) problems.push('cost_usd');
  if (row.familyFacts !== null) problems.push('family_facts');
  for (const list of [row.remoteRegions, row.remoteCountries, row.countries, row.cityIds]) if (list !== null && list.length === 0) problems.push('an empty list instead of NULL');
  // field_meta: every key is a field of the policy list or `role`; a value is present exactly where the column is.
  const present: Record<string, boolean> = {
    seniority: row.seniority !== null,
    track: row.track !== 'not_stated',
    employment_type: row.employmentType !== null,
    work_mode: row.workMode !== null,
    remote_regions: row.remoteRegions !== null,
    remote_countries: row.remoteCountries !== null,
    countries: row.countries !== null,
    city_ids: row.cityIds !== null,
    salary: row.salaryPeriod !== null,
  };
  for (const [key, entry] of Object.entries(row.fieldMeta)) {
    if (key !== 'role' && !(FIELD_POLICY_FIELDS as readonly string[]).includes(key)) problems.push(`field_meta key ${key}`);
    if (entry === undefined || entry.source !== 'rule' || !(entry.confidence >= 0.8 && entry.confidence <= 1) || !Array.isArray(entry.rules)) problems.push(`field_meta entry ${key}`);
  }
  for (const [field, has] of Object.entries(present)) if (has !== (field in row.fieldMeta)) problems.push(`field_meta ${field} does not follow its column`);
  if ((row.status === 'classified') !== ('role' in row.fieldMeta)) problems.push('field_meta role does not follow the status');
  return problems;
}
