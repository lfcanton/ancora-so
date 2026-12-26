/**
 * `/api/report-closed` route logic (W7, AC-D4), kept out of `next/*`.
 *
 * Accepts only `{ "id": string }` as JSON, at most 1 KB. A report is accepted
 * only for an id the current snapshot knows as open or unavailable; closed
 * and unknown ids answer `{ status: 'ignored' }` and store nothing. Known bots
 * are not stored and answer `ignored` too. Duplicates for the same id within
 * one hour are merged and answer `sent`; the daily limit answers `limited`
 * (HTTP 429 with `Retry-After`). With the production no-store default the
 * answer is `{ status: 'unavailable' }` (HTTP 503), never `sent`.
 *
 * Every response is small JSON `{ status }`, `Cache-Control: no-store`, never
 * echoes input and never carries a raw IP.
 */
import { getJob, requestNow } from '../data';
import { isFixtureSource } from '../data/snapshot/adapters';
import { openRequestSnapshot } from '../data/snapshot/request';
import { recordSeamRejection } from '../e2e/seam';
import { isKnownBot } from '../metrics';
import {
  MAX_REQUEST_BODY_BYTES,
  isValidJobId,
  methodNotAllowedResponse,
  readJsonObject,
  retryAfterSeconds,
  statusResponse,
  utcDay,
} from './http';
import { hashIp, clientIpFromRequest } from './ipHash';
import {
  getRecheckSink,
  recheckSinkIsAvailable,
  type RecheckSink,
} from './recheck';

export { methodNotAllowedResponse };

export interface ReportClosedDeps {
  now?: () => Date;
  getJob?: typeof getJob;
  sink?: RecheckSink;
  isBot?: (userAgent: string | null) => boolean;
  hashIp?: (ip: string, now: Date) => string;
  clientIp?: (request: Request) => string;
}

function defaultDeps(): Required<Omit<ReportClosedDeps, 'getJob'>> {
  return {
    now: requestNow,
    sink: getRecheckSink(),
    isBot: isKnownBot,
    hashIp,
    clientIp: clientIpFromRequest,
  };
}

/** Live mode opens the pinned request snapshot; fixture mode keeps the fixture source. */
async function readJobForReport(
  id: string,
  now: Date,
  override?: typeof getJob,
) {
  if (override !== undefined) return override(id, { now });
  if (isFixtureSource()) return getJob(id, { now });
  const opened = await openRequestSnapshot();
  if (!opened.ok) {
    return {
      status: 'error' as const,
      message: opened.error.message,
    };
  }
  return getJob(id, { now, source: opened.source });
}

export async function handleReportClosedRequest(
  request: Request,
  overrides?: ReportClosedDeps,
): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowedResponse();
  try {
    const deps: Required<Omit<ReportClosedDeps, 'getJob'>> & Pick<ReportClosedDeps, 'getJob'> = {
      ...defaultDeps(),
      ...overrides,
    };
    const parsed = await readJsonObject(request, MAX_REQUEST_BODY_BYTES);
    if (!parsed.ok) {
      recordSeamRejection('recheck');
      return statusResponse(400, 'error');
    }
    const keys = Object.keys(parsed.value);
    if (keys.length !== 1 || keys[0] !== 'id') {
      recordSeamRejection('recheck');
      return statusResponse(400, 'error');
    }
    const id = parsed.value.id;
    if (!isValidJobId(id)) {
      recordSeamRejection('recheck');
      return statusResponse(400, 'error');
    }

    const now = deps.now();
    const day = utcDay(now);
    if (day === null) {
      recordSeamRejection('recheck');
      return statusResponse(500, 'error');
    }

    // Known bots get the neutral answer and never reach the store or limiter.
    if (deps.isBot(request.headers.get('user-agent'))) {
      recordSeamRejection('recheck');
      return statusResponse(200, 'ignored');
    }

    const job = await readJobForReport(id, now, overrides?.getJob);
    if (job.status === 'closed' || job.status === 'notFound') {
      recordSeamRejection('recheck');
      return statusResponse(200, 'ignored');
    }
    if (job.status !== 'ok' && job.status !== 'unavailable') {
      recordSeamRejection('recheck');
      return statusResponse(500, 'error');
    }

    const sink = deps.sink;
    if (!recheckSinkIsAvailable(sink)) {
      recordSeamRejection('recheck');
      return statusResponse(503, 'unavailable');
    }
    const ipHash = deps.hashIp(deps.clientIp(request), now);
    const outcome = await sink.recordRecheck({ day, posting: id, ipHash });
    if (outcome === 'created' || outcome === 'merged') {
      return statusResponse(200, 'sent');
    }
    if (outcome === 'limited') {
      recordSeamRejection('recheck');
      return statusResponse(429, 'limited', {
        'Retry-After': retryAfterSeconds(now),
      });
    }
    recordSeamRejection('recheck');
    return statusResponse(500, 'error');
  } catch {
    // Never echo input or leak an error: answer the small neutral JSON shape.
    recordSeamRejection('recheck');
    return statusResponse(500, 'error');
  }
}
