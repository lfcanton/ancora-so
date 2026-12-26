/**
 * Client refresh route (W3a2): loads the same view model the server renderer
 * uses for a canonical query. Query input is validated with `resolveRoute`;
 * junk returns 400. Responses are private and never stored for now.
 */
import {
  POSTED_RANGES,
  resolveRoute,
  searchParamsToFilters,
} from '@/lib/filters';
import { TAXONOMY } from '@/lib/taxonomy';
import { requestNow } from '@/lib/data';
import { createRolesState } from '@/lib/roles-page/controller';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { loadRolesView } from '@/lib/roles-page/empty';
import { loadUnavailableView, regionFromBucket } from '@/lib/roles-page/load';

export const dynamic = 'force-dynamic';

const ALLOWED_KEYS = new Set([
  'fields',
  'roles',
  'levels',
  'modes',
  'remoteFrom',
  'countries',
  'cities',
  'industries',
  'types',
  'sources',
  'region',
  'posted',
  'salary',
  'q',
]);

const ROLE_KEYS = new Set(TAXONOMY.roles.map((role) => role.key));
const LIVE_FIELD_KEYS = new Set(
  TAXONOMY.fields
    .filter((field) => field.status === 'live')
    .map((field) => field.key),
);

function decodeToken(token: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    return null;
  }
  const clean = decoded.trim();
  return clean === '' ? null : clean;
}

function listTokens(values: readonly string[]): string[] | null {
  const tokens: string[] = [];
  for (const value of values) {
    for (const piece of value.split(',')) {
      const token = decodeToken(piece);
      if (token === null) return null;
      tokens.push(token);
    }
  }
  return tokens;
}

function validateQuery(params: URLSearchParams): string | null {
  for (const key of params.keys()) {
    if (!ALLOWED_KEYS.has(key)) return `Unknown parameter: ${key}`;
  }
  if (params.has('region')) {
    const parsed = searchParamsToFilters(params, {
      regionFromLocation: 'all',
    });
    if (!parsed.hasExplicitRegion) return 'Invalid region';
  }
  if (params.has('posted')) {
    for (const raw of params.getAll('posted')) {
      if (!(POSTED_RANGES as readonly string[]).includes(raw.trim().toLowerCase())) {
        return 'Invalid posted value';
      }
    }
  }
  if (params.has('salary')) {
    for (const raw of params.getAll('salary')) {
      if (raw !== '1') return 'Invalid salary value';
    }
  }
  if (params.has('q')) {
    for (const raw of params.getAll('q')) {
      if (raw.trim() === '') return 'Invalid query text';
    }
  }
  if (params.has('roles')) {
    const tokens = listTokens(params.getAll('roles'));
    if (
      tokens === null ||
      tokens.length === 0 ||
      !tokens.every((token) => ROLE_KEYS.has(token))
    ) {
      return 'Invalid roles';
    }
  }
  if (params.has('fields')) {
    const tokens = listTokens(params.getAll('fields'));
    if (
      tokens === null ||
      tokens.length === 0 ||
      !tokens.every((token) => LIVE_FIELD_KEYS.has(token))
    ) {
      return 'Invalid fields';
    }
  }
  return null;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const params = url.searchParams;
  const problem = validateQuery(params);
  if (problem !== null) {
    return jsonResponse({ error: problem }, 400);
  }

  const bucketRegion = regionFromBucket(
    request.headers.get('x-jb-region-bucket'),
  );
  const resolved = resolveRoute({
    pathname: '/',
    params,
    regionFromLocation: bucketRegion ?? undefined,
  });
  if (resolved.status !== 'ok') {
    return jsonResponse({ error: 'Route is not covered' }, 400);
  }

  const state = createRolesState(resolved, {
    regionFromLocation: bucketRegion ?? undefined,
  });
  const serverNow = requestNow().toISOString();
  const opened = await getRequestSnapshot();
  const view = opened.ok
    ? loadRolesView(state, {
        now: serverNow,
        regionBucket: bucketRegion,
        taxonomy: TAXONOMY,
        source: opened.source,
      })
    : loadUnavailableView({
        now: serverNow,
        cutAt: opened.cutAt,
        taxonomy: TAXONOMY,
      });
  return jsonResponse(view, 200);
}
