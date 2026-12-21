import { randomBytes } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';

export interface SeamState {
  enabled: true;
  views: Record<string, number>;
  clicks: Record<string, number>;
  alerts: number;
  rechecks: number;
  suggestions: number;
  rejections: {
    beacon: number;
    recheck: number;
    suggestion: number;
  };
}

/** A fresh IPv6 documentation address per test run (no fixed IPs). */
export function randomIp(): string {
  const a = randomBytes(2).toString('hex');
  const b = randomBytes(2).toString('hex');
  return `2001:db8:${a}:${b}::1`;
}

/** A fresh random token for unique careers URLs per test run. */
export function randomToken(): string {
  return randomBytes(6).toString('hex');
}

/** Read the test-only seam state from the production build (port 3101). */
export async function seamState(
  request: APIRequestContext,
): Promise<SeamState> {
  const response = await request.get('/api/__e2e/state');
  expect(response.status()).toBe(200);
  return (await response.json()) as SeamState;
}

/** Poll the seam state until `predicate` holds (bounded, no sleep loop). */
export async function expectSeam(
  request: APIRequestContext,
  predicate: (state: SeamState) => boolean,
  message: string,
): Promise<void> {
  await expect
    .poll(async () => predicate(await seamState(request)), {
      timeout: 15_000,
      message,
    })
    .toBe(true);
}

export async function resetSeamState(
  request: APIRequestContext,
): Promise<void> {
  const response = await request.post('/api/__e2e/reset');
  expect(response.status()).toBe(200);
}
