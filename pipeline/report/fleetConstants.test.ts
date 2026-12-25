// Row D27b: the report copies two numbers of the fleet guard (it imports nothing of another package); they must stay equal to the guard's own.
import { expect, test } from 'vitest';
import { FLEET_HOLD_AUDIT_PREFIX as GUARD_PREFIX, FLEET_HOLD_MAX_MS as GUARD_MAX } from '../scheduling/fleetGuard.ts';
import { FLEET_HOLD_AUDIT_PREFIX, FLEET_HOLD_MAX_MS } from './constants.ts';

test('the report reads the same hold marker and the same hold length as the fleet guard writes', () => {
  expect(FLEET_HOLD_AUDIT_PREFIX).toBe(GUARD_PREFIX);
  expect(FLEET_HOLD_MAX_MS).toBe(GUARD_MAX);
});
