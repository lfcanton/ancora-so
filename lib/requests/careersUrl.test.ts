import { describe, expect, test } from 'vitest';
import {
  MAX_CAREERS_URL_LENGTH,
  SUGGEST_URL_INVALID,
  SUGGEST_URL_REQUIRED,
  nameFromCareersUrl,
  normalizeCareersUrl,
  validateCareersUrl,
} from './careersUrl';

describe('validateCareersUrl (W7, backlog 82)', () => {
  test('requires a value and accepts a valid https careers URL', () => {
    expect(validateCareersUrl('')).toBe(SUGGEST_URL_REQUIRED);
    expect(validateCareersUrl('   ')).toBe(SUGGEST_URL_REQUIRED);
    expect(validateCareersUrl('https://jobs.example.com/careers')).toBeNull();
    expect(
      validateCareersUrl('  https://Jobs.Example.com:443/careers?team=design  '),
    ).toBeNull();
    expect(validateCareersUrl('https://sub.domain.example.co.uk/jobs')).toBeNull();
  });

  test('rejects non-https, missing/dotted host problems, whitespace, controls and backslashes', () => {
    const bad = [
      'jobs.example.com',
      'http://jobs.example.com',
      'ftp://jobs.example.com',
      'javascript:alert(1)',
      'https://jobs',
      'https://.example.com',
      'https://example.com.',
      'https://example..com',
      'https://exa mple.com',
      'https://example.com/a b',
      'https://example.com/\u0000',
      'https://example.com\\@evil.com',
      '',
    ];
    for (const value of bad) {
      if (value === '') continue;
      expect(validateCareersUrl(value), value).toBe(SUGGEST_URL_INVALID);
    }
  });

  test('rejects credentials in the authority', () => {
    for (const value of [
      'https://user:pass@jobs.example.com/careers',
      'https://user@jobs.example.com/careers',
      'https://:pass@jobs.example.com/careers',
      'https://@jobs.example.com/careers',
      'HTTPS://USER:PASS@JOBS.EXAMPLE.COM',
    ]) {
      expect(validateCareersUrl(value), value).toBe(SUGGEST_URL_INVALID);
    }
  });

  test('rejects localhost, private namespaces and every IP literal (including private ranges)', () => {
    for (const value of [
      'https://localhost/careers',
      'https://LOCALHOST:8443/careers',
      'https://app.localhost/careers',
      'https://printer.local/careers',
      'https://intranet.internal/careers',
      'https://router.home.arpa/careers',
      'https://127.0.0.1/careers',
      'https://10.0.0.5/careers',
      'https://172.16.0.1/careers',
      'https://172.31.255.254/careers',
      'https://192.168.1.10/careers',
      'https://169.254.1.1/careers',
      'https://0.0.0.0/careers',
      'https://100.64.0.1/careers',
      'https://[::1]/careers',
      'https://[2001:db8::1]/careers',
      'https://2130706433/careers',
      'https://127.1/careers',
    ]) {
      expect(validateCareersUrl(value), value).toBe(SUGGEST_URL_INVALID);
    }
  });

  test('enforces the 300-character maximum', () => {
    const prefix = 'https://jobs.example.com/';
    const exact = `${prefix}${'a'.repeat(MAX_CAREERS_URL_LENGTH - prefix.length)}`;
    expect(exact.length).toBe(MAX_CAREERS_URL_LENGTH);
    expect(validateCareersUrl(exact)).toBeNull();
    const over = `${exact}a`;
    expect(validateCareersUrl(over)).toBe(SUGGEST_URL_INVALID);
  });

  test('normalises a valid URL and returns null for invalid input', () => {
    expect(normalizeCareersUrl('  HTTPS://Jobs.Example.com:443/careers  ')).toBe(
      'https://jobs.example.com/careers',
    );
    expect(normalizeCareersUrl('https://jobs.example.com')).toBe(
      'https://jobs.example.com/',
    );
    expect(normalizeCareersUrl('https://user:pass@jobs.example.com')).toBeNull();
    expect(normalizeCareersUrl('https://localhost/jobs')).toBeNull();
    expect(normalizeCareersUrl('http://jobs.example.com')).toBeNull();
  });

  test('derives a fallback name from the hostname for the form glue', () => {
    expect(nameFromCareersUrl('https://www.jobs.example.com/careers')).toBe(
      'jobs.example.com',
    );
    expect(nameFromCareersUrl('not a url')).toBe('');
  });
});
