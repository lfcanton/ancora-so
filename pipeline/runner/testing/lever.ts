/** Lever-shaped boards with titles the test chooses: the recorded Lever postings with their ids, titles and links replaced (every other field is the real one). Test support only. */
import { readFileSync } from 'node:fs';
import type { Rig } from './rig.ts';

const SAMPLE = JSON.parse(readFileSync(new URL('../../../docs/briefs/row-d8a-samples/list.sample.json', import.meta.url), 'utf8')) as Record<string, unknown>[];

export const leverUrl = (slug: string): string => `https://api.lever.co/v0/postings/${slug}?mode=json`;
export const JSON_OK = { 'content-type': 'application/json; charset=utf-8' };
export const DESIGN_TITLES = ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Designer'];

export interface LeverPostingSpec {
  readonly id: string;
  readonly title: string;
  readonly applyUrl?: string;
  /** Which recorded posting is the base (default: by position). Two postings of one base share everything but the fields the spec sets (a merge needs equal pay, work mode and description). */
  readonly sample?: number;
}

/** A Lever body from `titles` (ids `<slug>-1`...) or from explicit specs. */
export function leverBody(slug: string, titles: readonly (string | LeverPostingSpec)[]): string {
  return JSON.stringify(
    titles.map((entry, index) => {
      const spec: LeverPostingSpec = typeof entry === 'string' ? { id: `${slug}-${index + 1}`, title: entry } : entry;
      const base = SAMPLE[(spec.sample ?? index) % SAMPLE.length] as Record<string, unknown>;
      return { ...base, id: spec.id, text: spec.title, hostedUrl: `https://jobs.lever.co/${slug}/${spec.id}`, applyUrl: spec.applyUrl ?? `https://jobs.lever.co/${slug}/${spec.id}/apply` };
    }),
  );
}

/** `n` Lever boards (ids 1..n, one company each, slugs `lv1`..), each serving `titles`. */
export async function leverBoards(rig: Rig, n: number, titles: readonly (string | LeverPostingSpec)[]): Promise<void> {
  for (let id = 1; id <= n; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({ id, feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' } });
    rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, titles) };
  }
}
