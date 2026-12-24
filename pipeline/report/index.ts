/** Weekly report (row D20, AC-M4, AC-P5, architecture §6): a pure builder and renderer, one read-only query layer, and `scripts/report.ts`. */
export { buildReport, NO_COUNTERS, NO_COUNTERS_PREVIOUS, UNAVAILABLE } from './build.ts';
export { renderMarkdown } from './render.ts';
export { computeWindow } from './window.ts';
export { generateReport, loadReportInput, type ReportClient, type LoadOptions } from './load.ts';
export { parseReportEnv, type ReportEnv } from './env.ts';
export * from './constants.ts';
export type * from './types.ts';
