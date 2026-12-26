/**
 * Per-request pinned snapshot for the Roles / job / companies routes (row
 * W10a fix, W10a-2). React `cache()` is request-scoped in the Next server:
 * `generateMetadata`, the page and the route render of one request share the
 * FIRST `openRequestSnapshot()` result, so the generation they see is pinned
 * for the whole request. The proxy runs outside the render request and keeps
 * its own snapshot for the closed-job rewrite only.
 */
import { cache } from 'react';
import {
  openRequestSnapshot,
  type RequestSnapshot,
} from '@/lib/data/snapshot/request';

export const getRequestSnapshot = cache(
  async (): Promise<RequestSnapshot> => openRequestSnapshot(),
);
