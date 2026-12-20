import { describe, expect, test, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: () => null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}));

import * as rootPage from '../app/page';
import * as bucketPage from '../app/r/[bucket]/page';
import * as rolesRoute from '../app/api/roles/route';

/**
 * The pages and API route are asserted through their exported route config:
 * `dynamic = 'force-dynamic'` makes Next render them per request and emit
 * `private` + `no-store` Cache-Control (no cache poisoning from an SSR error
 * response). Resolved response headers differ between dev and production
 * builds, so the configuration is asserted here, while `/api/roles` also sets
 * and tests its exact `Cache-Control: private, no-store` header directly.
 */
describe('roles routes are private and no-store', () => {
  test('/ and /r/[bucket] force dynamic rendering', () => {
    expect(rootPage.dynamic).toBe('force-dynamic');
    expect(bucketPage.dynamic).toBe('force-dynamic');
  });

  test('/api/roles forces dynamic rendering alongside its explicit no-store header', () => {
    expect(rolesRoute.dynamic).toBe('force-dynamic');
  });
});
