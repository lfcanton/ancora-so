import { expectTypeOf, test } from 'vitest';
import type { RoleRow as JobRowRoleRow } from '../JobRow';
import type { RoleRow as LoadRoleRow } from '../../../lib/roles-page/load';

test('load RoleRow mirror stays in sync with JobRow RoleRow', () => {
  expectTypeOf<Omit<LoadRoleRow, 'verifiedAt'>>().toEqualTypeOf<
    Omit<JobRowRoleRow, 'checkedFallback'>
  >();
  expectTypeOf<LoadRoleRow['checkedAgeMinutes']>().toEqualTypeOf<
    JobRowRoleRow['checkedAgeMinutes']
  >();
  expectTypeOf<JobRowRoleRow['checkedFallback']>().toEqualTypeOf<
    string | undefined
  >();
});
