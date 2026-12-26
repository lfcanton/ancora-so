/** `pipeline/adapters`: one folder per source; `common/` holds what two or more of them share. */
export * from './common/htmlText.ts';
export * from './greenhouse/index.ts';
// Lever (D8a): the names that are its own, plus the whole module as a namespace (its `parseBoard`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with Greenhouse's).
export { createLeverAdapter, LEVER_EU_HOST, LEVER_HOST, LEVER_HOSTS, LEVER_MAX_RESPONSE_BYTES, LEVER_SOURCE } from './lever/index.ts';
export * as lever from './lever/index.ts';
// Ashby (D8b): the names that are its own, plus the whole module as a namespace (its `parseBoard`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { ASHBY_HOST, ASHBY_MAX_RESPONSE_BYTES, ASHBY_SOURCE, createAshbyAdapter } from './ashby/index.ts';
export * as ashby from './ashby/index.ts';
// Recruitee (D8c): the names that are its own, plus the whole module as a namespace (its `parseBoard`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { createRecruiteeAdapter, RECRUITEE_DOMAIN, RECRUITEE_MAX_RESPONSE_BYTES, RECRUITEE_SOURCE, recruiteeHost } from './recruitee/index.ts';
export * as recruitee from './recruitee/index.ts';
// Personio (D8d): the names that are its own, plus the whole module as a namespace (its `parseFeed`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { createPersonioAdapter, PERSONIO_DOMAINS, PERSONIO_MAX_RESPONSE_BYTES, PERSONIO_SOURCE, personioHost } from './personio/index.ts';
export * as personio from './personio/index.ts';
// Workday (D26d): the names that are its own, plus the whole module as a namespace (its `parseListPage`, `toRawPosting`, `isDefinitiveNotFound`, `locationsOf` ... share names with the others').
export { createWorkdayAdapter, MIN_REQUEST_GAP_MS as WORKDAY_MIN_REQUEST_GAP_MS, TENANTS as WORKDAY_TENANTS, WORKDAY_SOURCE } from './workday/index.ts';
export * as workday from './workday/index.ts';
// Workable (D26a): the names that are its own, plus the whole module as a namespace (its `parseList`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { createWorkableAdapter, MAX_DETAILS_PER_RUN as WORKABLE_MAX_DETAILS_PER_RUN, WORKABLE_HOST, WORKABLE_MAX_RESPONSE_BYTES, WORKABLE_SOURCE } from './workable/index.ts';
export * as workable from './workable/index.ts';
// Teamtailor (D26b): the names that are its own, plus the whole module as a namespace (its `parsePage`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { createTeamtailorAdapter, MAX_PAGES as TEAMTAILOR_MAX_PAGES, PAGE_SIZE as TEAMTAILOR_PAGE_SIZE, TEAMTAILOR_DOMAIN, TEAMTAILOR_MAX_RESPONSE_BYTES, TEAMTAILOR_SOURCE, teamtailorHost } from './teamtailor/index.ts';
export * as teamtailor from './teamtailor/index.ts';
// Pinpoint (D28a): the names that are its own, plus the whole module as a namespace (its `parseFeed`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { createPinpointAdapter, MAX_POSTINGS as PINPOINT_MAX_POSTINGS, PINPOINT_DOMAIN, PINPOINT_MAX_RESPONSE_BYTES, PINPOINT_SOURCE, pinpointHost } from './pinpoint/index.ts';
export * as pinpoint from './pinpoint/index.ts';
// BambooHR (D28b): the names that are its own, plus the whole module as a namespace (its `parseList`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { BAMBOOHR_DOMAIN, BAMBOOHR_MAX_RESPONSE_BYTES, BAMBOOHR_SOURCE, MAX_DETAILS_PER_RUN as BAMBOOHR_MAX_DETAILS_PER_RUN, MAX_POSTINGS as BAMBOOHR_MAX_POSTINGS, MIN_REQUEST_GAP_MS as BAMBOOHR_MIN_REQUEST_GAP_MS, TENANTS as BAMBOOHR_TENANTS, bamboohrHost, createBambooHrAdapter } from './bamboohr/index.ts';
export * as bamboohr from './bamboohr/index.ts';
// Breezy (D28c): the names that are its own, plus the whole module as a namespace (its `parseFeed`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with the others').
export { BREEZY_DOMAIN, BREEZY_MAX_RESPONSE_BYTES, BREEZY_SOURCE, breezyFeedUrl, breezyHost, createBreezyAdapter, MAX_POSTINGS as BREEZY_MAX_POSTINGS, MIN_REQUEST_GAP_MS as BREEZY_MIN_REQUEST_GAP_MS, TENANTS as BREEZY_TENANTS } from './breezy/index.ts';
export * as breezy from './breezy/index.ts';
