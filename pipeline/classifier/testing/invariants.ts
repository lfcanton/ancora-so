/** The invariants of row D10a decision 1, as a pure checker the tests call on every result (no test framework here). */
import { fieldOfRole, ROLES } from '../../../lib/taxonomy.ts';
import type { RoleResult } from '../types.ts';

/** What is wrong with a result, in words; empty when it satisfies every invariant. */
export function invariantProblems(result: RoleResult): string[] {
  const problems: string[] = [];
  if (!['in_scope', 'out_of_scope', 'uncertain'].includes(result.decision)) problems.push(`decision ${String(result.decision)}`);
  if (!Array.isArray(result.rules) || !result.rules.every((rule) => typeof rule === 'string')) problems.push('rules is not a list of strings');
  if (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1) problems.push(`confidence ${result.confidence} outside [0, 1]`);
  if (result.decision === 'in_scope') {
    if (result.role === null || result.family === null) problems.push('in_scope without a family and a role');
    else {
      if (!ROLES.some((role) => role.key === result.role)) problems.push(`role ${result.role} is not in the taxonomy`);
      if (result.family !== fieldOfRole(result.role)?.key) problems.push(`family ${result.family} is not the family of ${result.role}`);
    }
    if (result.confidence < 0.8 || result.confidence > 1) problems.push(`in_scope confidence ${result.confidence} outside [0.8, 1]`);
  } else {
    if (result.role !== null || result.family !== null) problems.push(`${result.decision} carries a family or a role`);
    if (result.decision === 'uncertain' && result.confidence >= 0.8) problems.push(`uncertain confidence ${result.confidence} is not below 0.8`);
  }
  return problems;
}
