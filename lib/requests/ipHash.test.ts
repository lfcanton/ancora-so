import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
  IP_HASH_LENGTH,
  clientIpFromRequest,
  hashIp,
  hashRequestIp,
  ipSaltMemorySizeForTests,
  resetIpSaltMemoryForTests,
} from './ipHash';

const BODY = null;

function requestWith(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/report-closed', {
    method: 'POST',
    headers,
    body: BODY,
  });
}

const originalEnvSalt = process.env.JB_IP_SALT;

beforeEach(() => {
  resetIpSaltMemoryForTests();
  delete process.env.JB_IP_SALT;
});

afterEach(() => {
  resetIpSaltMemoryForTests();
  if (originalEnvSalt === undefined) delete process.env.JB_IP_SALT;
  else process.env.JB_IP_SALT = originalEnvSalt;
});

describe('salted IP hash (W7, AC-B2)', () => {
  test('is 16 lowercase hex, deterministic per day and never contains the raw IP', () => {
    const day = new Date('2026-12-20T12:00:00.000Z');
    const first = hashIp('203.0.113.9', day);
    const second = hashIp('203.0.113.9', new Date('2026-12-20T23:59:59.000Z'));
    expect(first).toMatch(/^[0-9a-f]{16}$/);
    expect(first).toHaveLength(IP_HASH_LENGTH);
    expect(first).toBe(second);
    expect(first).not.toContain('203');
    expect(first).not.toContain('113');
    expect(hashIp('203.0.113.10', day)).not.toBe(first);
  });

  test('rotates at UTC midnight', () => {
    const before = new Date('2026-12-20T23:59:59.999Z');
    const after = new Date('2026-12-21T00:00:00.000Z');
    expect(hashIp('203.0.113.9', before)).not.toBe(
      hashIp('203.0.113.9', after),
    );
  });

  test('derives a deterministic daily salt from JB_IP_SALT when set', () => {
    process.env.JB_IP_SALT = 'test-master-salt';
    const day = new Date('2026-12-20T12:00:00.000Z');
    const fromMemoryOne = hashIp('203.0.113.9', day);
    resetIpSaltMemoryForTests();
    const fromMemoryTwo = hashIp('203.0.113.9', new Date('2026-12-20T13:00:00.000Z'));
    expect(fromMemoryOne).toBe(fromMemoryTwo);
    // A different master salt gives a different hash for the same IP and day.
    process.env.JB_IP_SALT = 'another-master-salt';
    expect(hashIp('203.0.113.9', day)).not.toBe(fromMemoryOne);
    // Still rotates at UTC midnight with a master salt.
    expect(hashIp('203.0.113.9', new Date('2026-12-21T00:00:00.000Z'))).not.toBe(
      hashIp('203.0.113.9', new Date('2026-12-20T23:59:59.000Z')),
    );
  });

  test('keeps at most 7 days of random daily salts and deletes older ones', () => {
    const start = Date.parse('2026-12-01T12:00:00.000Z');
    for (let offset = 0; offset < 10; offset += 1) {
      hashIp('203.0.113.9', new Date(start + offset * 24 * 60 * 60 * 1000));
    }
    // Day 0..9 requested: salts for days 0,1,2 are older than 7 days and dropped.
    expect(ipSaltMemorySizeForTests()).toBeLessThanOrEqual(7);
    expect(ipSaltMemorySizeForTests()).toBe(7);
  });

  test('extracts the client IP from hosting headers and never logs it', () => {
    expect(
      clientIpFromRequest(
        requestWith({
          'x-vercel-forwarded-for': '198.51.100.7, 10.0.0.1',
          'x-forwarded-for': '203.0.113.1',
        }),
      ),
    ).toBe('198.51.100.7');
    expect(
      clientIpFromRequest(
        requestWith({ 'x-forwarded-for': '203.0.113.2, 10.0.0.1' }),
      ),
    ).toBe('203.0.113.2');
    expect(clientIpFromRequest(requestWith({ 'x-real-ip': '203.0.113.3' }))).toBe(
      '203.0.113.3',
    );
    expect(clientIpFromRequest(requestWith())).toBe('unknown');

    const req = requestWith({ 'x-forwarded-for': '203.0.113.4' });
    const now = new Date('2026-12-20T12:00:00.000Z');
    expect(hashRequestIp(req, now)).toBe(
      hashIp('203.0.113.4', now),
    );
  });
});
