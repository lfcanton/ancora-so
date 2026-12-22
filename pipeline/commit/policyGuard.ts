/**
 * The guard of backlog 183: `classifyFetch` and `applyObservation` must have read ONE policy.
 * Pure. The caller passes one `SchedulePolicy` and states the `FetchPolicy` it classified with;
 * they must be the same object or equal field by field (arrays included).
 */
import type { FetchPolicy } from '../core/policy.ts';
import { PolicyMismatchError } from './errors.ts';

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((key) => deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
  }
  return false;
}

/** The name of the first field in which the two policies differ, or null when they are the same policy. */
export function firstPolicyDifference(classifiedWith: FetchPolicy, scheduled: FetchPolicy): string | null {
  if (classifiedWith === scheduled) return null;
  const keys = new Set([...Object.keys(classifiedWith), ...Object.keys(scheduled)]);
  for (const key of keys) {
    if (!deepEqual((classifiedWith as unknown as Record<string, unknown>)[key], (scheduled as unknown as Record<string, unknown>)[key])) return key;
  }
  return null;
}

/** Throws `PolicyMismatchError` naming the first differing field. */
export function assertSamePolicy(classifiedWith: FetchPolicy, scheduled: FetchPolicy): void {
  const differing = firstPolicyDifference(classifiedWith, scheduled);
  if (differing !== null) throw new PolicyMismatchError(differing);
}
