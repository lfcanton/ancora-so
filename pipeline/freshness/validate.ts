/**
 * Reading a freshness result back (row D22): `parseFreshnessResult(value)` takes JSON that was parsed from a file and returns a CLEAN `FreshnessResult` or says it is not one. PURE.
 *
 * The weekly report prints figures from this file, so it trusts nothing in it: every field is checked for its type, its range and (for the few strings that are printed) its charset
 * and length; the counts must agree with each other (the number of postings with the visible count and the size, `sampledAll` with both); a reason is present exactly for an
 * `unverifiable` posting; and the output is a NEW object holding only the known fields (an extra key is dropped, never carried on). A file that fails any check is "malformed": the
 * report says so and shows no figure from it.
 */
import { isoWeek } from './shuffle.ts';
import { FRESHNESS_SCHEMA, METHODS, REASONS, SAMPLE_SIZE, VERDICTS, type FreshnessResult, type Method, type PostingResult, type Reason, type VerdictKind } from './types.ts';

export type Parsed = { readonly ok: true; readonly value: FreshnessResult } | { readonly ok: false; readonly why: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const text = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const instant = (value: unknown): value is string => typeof value === 'string' && ISO.test(value) && !Number.isNaN(Date.parse(value));

const ATS = /^[a-z][a-z0-9_]{0,31}$/;
const HOST = /^[a-z0-9][a-z0-9.-]{0,252}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
const EXTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const SEED = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const WEEK = /^\d{4}-W\d{2}$/;

const fail = (why: string): Parsed => ({ ok: false, why });

function readPosting(value: unknown, index: number): PostingResult | string {
  const at = `postings[${index}]`;
  if (!isRecord(value)) return `${at} is not an object`;
  const { postingId, boardId, ats, host, slug, externalId, applyHost, method, verdict, reason, lastSeenAt, boardLastHealthyAt } = value;
  if (!count(postingId) || !count(boardId)) return `${at} has an id that is not a whole number`;
  if (!text(ats, ATS)) return `${at}.ats is not a source name`;
  if (!text(host, HOST)) return `${at}.host is not a host`;
  if (!text(slug, SLUG)) return `${at}.slug is not a slug`;
  if (!text(externalId, EXTERNAL_ID)) return `${at}.externalId is not an id`;
  if (applyHost !== null && !text(applyHost, HOST)) return `${at}.applyHost is not a host or null`;
  if (typeof method !== 'string' || !(METHODS as readonly string[]).includes(method)) return `${at}.method is not a method`;
  if (typeof verdict !== 'string' || !(VERDICTS as readonly string[]).includes(verdict)) return `${at}.verdict is not a verdict`;
  if (verdict === 'unverifiable') {
    if (typeof reason !== 'string' || !(REASONS as readonly string[]).includes(reason)) return `${at}.reason is not a reason`;
  } else if (reason !== null) return `${at}.reason must be null for a verified posting`;
  if (method === 'none' && (verdict !== 'unverifiable' || reason !== 'no_method')) return `${at} has no method but a verdict that needs one`;
  if (!instant(lastSeenAt) || !instant(boardLastHealthyAt)) return `${at} has a time that is not an ISO instant`;
  return {
    postingId,
    boardId,
    ats,
    host,
    slug,
    externalId,
    applyHost,
    method: method as Method,
    verdict: verdict as VerdictKind,
    reason: verdict === 'unverifiable' ? (reason as Reason) : null,
    lastSeenAt,
    boardLastHealthyAt,
  };
}

export function parseFreshnessResult(value: unknown): Parsed {
  if (!isRecord(value)) return fail('the file is not a JSON object');
  if (value.schema !== FRESHNESS_SCHEMA) return fail('the schema is not the one this code reads');
  const { generatedAt, finishedAt, week, seed, sampleSize, visibleCount, sampledAll, budgetMs, budgetExhausted, checkRequests, networkRequests, postings } = value;
  if (!instant(generatedAt) || !instant(finishedAt)) return fail('generatedAt or finishedAt is not an ISO instant');
  if (Date.parse(finishedAt) < Date.parse(generatedAt)) return fail('the sample finished before it started');
  if (!text(week, WEEK) || week !== isoWeek(new Date(generatedAt))) return fail('the week is not the ISO week of generatedAt');
  if (!text(seed, SEED)) return fail('the seed is not a short plain string');
  if (!count(sampleSize, SAMPLE_SIZE) || sampleSize < 1) return fail(`sampleSize is not a whole number from 1 to ${SAMPLE_SIZE}`);
  if (!count(visibleCount)) return fail('visibleCount is not a whole number');
  if (typeof sampledAll !== 'boolean' || sampledAll !== visibleCount <= sampleSize) return fail('sampledAll does not agree with visibleCount and sampleSize');
  if (!count(budgetMs, 24 * 3_600_000) || budgetMs < 1) return fail('budgetMs is not a whole number of milliseconds');
  if (typeof budgetExhausted !== 'boolean') return fail('budgetExhausted is not a boolean');
  if (!count(checkRequests) || !count(networkRequests) || checkRequests > networkRequests) return fail('the request counts are not whole numbers that agree');
  if (!Array.isArray(postings)) return fail('postings is not a list');
  if (postings.length !== Math.min(visibleCount, sampleSize)) return fail('the number of postings does not agree with visibleCount and sampleSize');
  const clean: PostingResult[] = [];
  const seen = new Set<number>();
  for (const [index, entry] of postings.entries()) {
    const posting = readPosting(entry, index);
    if (typeof posting === 'string') return fail(posting);
    if (seen.has(posting.postingId)) return fail(`postings[${index}] repeats a posting id`);
    seen.add(posting.postingId);
    clean.push(posting);
  }
  return {
    ok: true,
    value: { schema: FRESHNESS_SCHEMA, generatedAt, finishedAt, week, seed, sampleSize, visibleCount, sampledAll, budgetMs, budgetExhausted, checkRequests, networkRequests, postings: clean },
  };
}
