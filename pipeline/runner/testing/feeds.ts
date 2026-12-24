/**
 * The recorded feeds of the five ATS as routes of a fake `fetch` (row D15a): the REAL sample bodies of `docs/briefs/row-d7-samples` to `row-d8d-samples`,
 * served at the URLs the real adapters request. Test support only (it reads files); nothing here touches the network.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FakeRoute } from '../../core/fakes.ts';

const DOCS = fileURLToPath(new URL('../../../docs/briefs/', import.meta.url));
const read = (path: string): string => readFileSync(`${DOCS}${path}`, 'utf8');

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;
const json = (body: string): FakeRoute => ({ status: 200, headers: JSON_HEADERS, body });

export interface FeedBoard {
  readonly ats: 'greenhouse' | 'lever' | 'ashby' | 'recruitee' | 'personio';
  readonly slug: string;
  readonly host: string;
  /** The board URL (the index for Greenhouse). */
  readonly url: string;
  /** Routes of the whole feed: the board, and for Greenhouse its details. */
  routes(): Record<string, FakeRoute>;
  /** How many postings the sample feed holds. */
  readonly postings: number;
}

const GH_IDS = ['6180005004', '6203089004', '6231027004', '6235282004', '6247174004', '6251950004', '6283245004'] as const;

export const GREENHOUSE: FeedBoard = {
  ats: 'greenhouse',
  slug: 'figma',
  host: 'boards-api.greenhouse.io',
  url: 'https://boards-api.greenhouse.io/v1/boards/figma/jobs',
  postings: 7,
  routes() {
    const routes: Record<string, FakeRoute> = { [this.url]: json(read('row-d7-samples/list.sample.json')) };
    for (const id of GH_IDS) routes[`https://boards-api.greenhouse.io/v1/boards/figma/jobs/${id}`] = json(read(`row-d7-samples/detail-${id}.sample.json`));
    return routes;
  },
};

export const LEVER: FeedBoard = {
  ats: 'lever',
  slug: 'palantir',
  host: 'api.lever.co',
  url: 'https://api.lever.co/v0/postings/palantir?mode=json',
  postings: 4,
  routes() {
    return { [this.url]: json(read('row-d8a-samples/list.sample.json')) };
  },
};

export const ASHBY: FeedBoard = {
  ats: 'ashby',
  slug: 'ramp',
  host: 'api.ashbyhq.com',
  url: 'https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true',
  postings: 6,
  routes() {
    return { [this.url]: json(read('row-d8b-samples/list.sample.json')) };
  },
};

export const RECRUITEE: FeedBoard = {
  ats: 'recruitee',
  slug: 'aaff',
  host: 'aaff.recruitee.com',
  url: 'https://aaff.recruitee.com/api/offers/',
  postings: 6,
  routes() {
    return { [this.url]: json(read('row-d8c-samples/list.sample.json')) };
  },
};

export const PERSONIO: FeedBoard = {
  ats: 'personio',
  slug: 'socialhub',
  host: 'socialhub.jobs.personio.de',
  url: 'https://socialhub.jobs.personio.de/xml',
  postings: 2,
  routes() {
    return { [this.url]: { status: 200, headers: { 'content-type': 'text/xml' }, body: read('row-d8d-samples/list.sample.xml') } };
  },
};

export const FEED_BOARDS = [GREENHOUSE, LEVER, ASHBY, RECRUITEE, PERSONIO] as const;

/** The Lever board answering "no such board" the way the real API does (definitive not-found, C2). */
export const LEVER_NOT_FOUND: FakeRoute = { status: 404, headers: JSON_HEADERS, body: read('row-d8a-samples/not-found.sample.json') };
