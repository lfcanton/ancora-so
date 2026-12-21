import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import robots, { ROBOTS_DISALLOW } from './robots';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

function routeFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...routeFiles(full));
    } else if (/^(page|route)\.tsx?$/.test(entry)) {
      files.push(relative(appRoot, full));
    }
  }
  return files;
}

type Rule = {
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
};

function firstRule(): Rule {
  const data = robots();
  return Array.isArray(data.rules) ? data.rules[0] : data.rules;
}

function patternMatches(pattern: string, path: string): boolean {
  if (pattern === '/*?') return path.includes('?');
  if (pattern === '/') return true;
  const trimmed = pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  return path === trimmed || path.startsWith(pattern);
}

function isAllowed(path: string): boolean {
  const rule = firstRule();
  const disallow = Array.isArray(rule.disallow)
    ? rule.disallow
    : rule.disallow
      ? [rule.disallow]
      : [];
  const allow = Array.isArray(rule.allow)
    ? rule.allow
    : rule.allow
      ? [rule.allow]
      : [];
  if (disallow.some((pattern) => patternMatches(pattern, path))) return false;
  return allow.some((pattern) => patternMatches(pattern, path));
}

describe('robots.txt', () => {
  test('the generated rules and sitemap URL match spec §2', () => {
    const data = robots();
    expect(data.rules).toEqual({
      userAgent: '*',
      allow: '/',
      disallow: [...ROBOTS_DISALLOW],
    });
    expect(ROBOTS_DISALLOW).toEqual([
      '/api/',
      '/out/',
      '/r/',
      '/job-closed/',
      '/*?',
    ]);
    expect(data.sitemap).toBe('https://ancora.so/sitemap.xml');
  });

  test('every API and redirect route folder in app/ is disallowed', () => {
    const files = routeFiles(appRoot);
    const apiRoutes = files.filter((file) => file.startsWith('api/'));
    expect(apiRoutes.length).toBeGreaterThan(0);
    for (const file of apiRoutes) {
      const name = file.split('/')[1];
      expect(isAllowed(`/api/${name}`), file).toBe(false);
    }
    for (const path of [
      '/api',
      '/api/beacon',
      '/api/roles',
      '/api/report-closed',
      '/api/suggest-company',
      '/out/p1',
      '/out/p1?loc=0',
      '/r/europe',
      '/r/all',
      '/job-closed/p99-senior-product-designer-checkout',
    ]) {
      expect(isAllowed(path), path).toBe(false);
    }
  });

  test('every serialisable route folder in app/ is accounted for: disallowed or indexable', () => {
    const files = routeFiles(appRoot);
    const topFolders = new Set(
      files
        .filter((file) => !file.startsWith('@peek/'))
        .map((file) => {
          const clean = file.replace(/^\(roles\)\//, '');
          const slash = clean.indexOf('/');
          return slash === -1 ? '.' : clean.slice(0, slash);
        }),
    );
    // Adding a new top-level route folder must revisit the robots rules.
    expect([...topFolders].sort()).toEqual([
      '.',
      'about',
      'api',
      'companies',
      'job-closed',
      'jobs',
      'out',
      'r',
    ]);

    // Root page, Companies, About and the open job facts page are allowed.
    for (const path of [
      '/',
      '/companies',
      '/about',
      '/jobs/p1-senior-product-designer',
    ]) {
      expect(isAllowed(path), path).toBe(true);
    }
  });

  test('sitemap.xml and robots.txt are allowed, and /_next/ assets are not disallowed (crawlers need them)', () => {
    for (const path of [
      '/sitemap.xml',
      '/robots.txt',
      '/_next/static/chunks/app.js',
      '/_next/image',
    ]) {
      expect(isAllowed(path), path).toBe(true);
    }
  });

  test('every URL with a query parameter is disallowed, including indexable paths', () => {
    for (const path of [
      '/?region=all',
      '/?role=research',
      '/companies?company=c1',
      '/about?x=1',
      '/jobs/p1-senior-product-designer?ref=feed',
    ]) {
      expect(isAllowed(path), path).toBe(false);
    }
  });
});
