#!/usr/bin/env node
/**
 * Lighthouse mobile budget (row W13, AC-R1).
 *
 * Runs the committed budget in lighthouse-budget.json against a production
 * server (`next start`) on a free port, with Playwright's Chromium and the
 * default Lighthouse mobile preset (mobile emulation, simulated 4G, 4x CPU
 * slowdown). The JB_E2E seam is forced off and verified absent.
 *
 * Only this script's own processes are stopped, by captured PID / process
 * group. `next build` is done by the caller (`npm run lighthouse` expects a
 * build in .next).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from '@playwright/test';
import lighthouse from 'lighthouse';
import { describeShifts, layoutShiftSummary } from './lighthouse-shifts.mjs';

const { chromium } = pw;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_PATH = join(ROOT, 'lighthouse-budget.json');
const OUTPUT_DIR = join(ROOT, 'test-results', 'lighthouse');
const OUTPUT_PATH = join(OUTPUT_DIR, 'report.json');
const RUNS_PER_PAGE = 3;

const PAGES = [
  { id: 'home', label: '/', path: '/', isHome: true },
  { id: 'companies', label: '/companies', path: '/companies' },
  { id: 'about', label: '/about', path: '/about' },
  {
    id: 'job-open',
    label: '/jobs/p1-senior-product-designer',
    path: '/jobs/p1-senior-product-designer',
  },
];

const activeChildren = new Set();

function log(message) {
  process.stdout.write(`${message}\n`);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else resolvePromise(port);
      });
    });
  });
}

function stopProcess(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill(signal);
  } catch {
    // Already gone.
  }
}

function stopProcessGroup(child, signal = 'SIGTERM') {
  if (!child || !child.pid) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

async function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;
  return await new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    child.once('exit', () => finish(true));
    setTimeout(() => finish(false), timeoutMs);
  });
}

async function stopByPid(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  stopProcess(child, 'SIGTERM');
  const exited = await waitForExit(child, 5_000);
  if (!exited) {
    stopProcess(child, 'SIGKILL');
    await waitForExit(child, 2_000);
  }
}

async function stopGroup(child) {
  if (!child || !child.pid) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  stopProcessGroup(child, 'SIGTERM');
  const exited = await waitForExit(child, 5_000);
  if (!exited) {
    stopProcessGroup(child, 'SIGKILL');
    await waitForExit(child, 2_000);
  }
}

let serverChild = null;
let chromeChild = null;
let chromeProfileDir = null;
let cleaningUp = false;

async function cleanup() {
  if (cleaningUp) return;
  cleaningUp = true;
  await stopGroup(chromeChild);
  chromeChild = null;
  if (chromeProfileDir) {
    try {
      rmSync(chromeProfileDir, { recursive: true, force: true });
    } catch {
      // Best effort temp cleanup.
    }
    chromeProfileDir = null;
  }
  await stopByPid(serverChild);
  serverChild = null;
  activeChildren.clear();
}

function installCleanupHandlers() {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, async () => {
      await cleanup();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
  process.on('uncaughtException', async (error) => {
    console.error(error);
    await cleanup();
    process.exit(1);
  });
  process.on('unhandledRejection', async (error) => {
    console.error(error);
    await cleanup();
    process.exit(1);
  });
  process.on('exit', () => {
    // Last-resort synchronous stop of only our captured processes.
    if (chromeChild && chromeChild.pid) {
      try {
        process.kill(-chromeChild.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    if (serverChild && serverChild.pid) {
      try {
        serverChild.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    }
  });
}

async function waitForHttp(url, timeoutMs, accept = (status) => status >= 200 && status < 500) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(2_000),
      });
      if (accept(response.status)) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError?.message ?? 'no response'}`);
}

async function startProductionServer() {
  if (!existsSync(join(ROOT, '.next', 'BUILD_ID'))) {
    throw new Error(
      'No production build found (.next/BUILD_ID missing). Run `npm run build` first.',
    );
  }
  const port = await freePort();
  const nextBin = join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
  const env = {
    ...process.env,
    NODE_ENV: 'production',
  };
  delete env.JB_E2E;
  const child = spawn(
    process.execPath,
    [nextBin, 'start', '--port', String(port)],
    {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  activeChildren.add(child);
  const output = [];
  let launchError = null;
  child.stderr.on('data', (chunk) => {
    output.push(String(chunk));
  });
  child.once('error', (error) => {
    launchError = error;
  });
  child.once('exit', (code, signal) => {
    activeChildren.delete(child);
    if (code !== 0 && serverChild === child) {
      output.push(`server exited code=${code} signal=${signal ?? ''}`);
    }
  });
  serverChild = child;
  const baseUrl = `http://localhost:${port}`;
  try {
    await waitForHttp(`${baseUrl}/robots.txt`, 30_000);
  } catch (error) {
    if (launchError) throw launchError;
    const details = output.join('').trim();
    throw new Error(`${error.message}${details ? `\n${details}` : ''}`);
  }
  // Prove the test seam is off in this production configuration.
  const seam = await fetch(`${baseUrl}/api/__e2e/state`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(5_000),
  });
  if (seam.status !== 404) {
    await stopByPid(child);
    serverChild = null;
    throw new Error(
      `JB_E2E seam must be OFF for Lighthouse, but /api/__e2e/state answered ${seam.status}`,
    );
  }
  return { baseUrl, port, child };
}

async function measureCardCount(baseUrl) {
  const response = await fetch(`${baseUrl}/`, { redirect: 'manual' });
  if (response.status !== 200) {
    throw new Error(`GET / for the card count answered ${response.status}`);
  }
  const html = await response.text();
  const matches = html.match(/data-row-link=""/g) ?? [];
  return matches.length;
}

function chromeFlags(debugPort, userDataDir) {
  const flags = [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--disable-translate',
    '--metrics-recording-only',
    '--mute-audio',
    '--hide-scrollbars',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--force-color-profile=srgb',
    '--password-store=basic',
    '--use-mock-keychain',
  ];
  if (process.env.CI) flags.push('--no-sandbox');
  return flags;
}

async function launchChrome() {
  const debugPort = await freePort();
  const profileDir = mkdtempSync(join(tmpdir(), 'ancora-lighthouse-'));
  const executable = chromium.executablePath();
  if (!existsSync(executable)) {
    throw new Error(
      `Playwright Chromium is missing at ${executable}. Run npx playwright install chromium.`,
    );
  }
  const child = spawn(executable, chromeFlags(debugPort, profileDir), {
    stdio: 'ignore',
    detached: true,
  });
  activeChildren.add(child);
  chromeChild = child;
  chromeProfileDir = profileDir;
  child.once('exit', () => {
    if (chromeChild === child) chromeChild = null;
  });
  let launchError = null;
  child.once('error', (error) => {
    launchError = error;
  });
  try {
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`, 20_000, (status) => status === 200);
  } catch (error) {
    if (launchError) throw launchError;
    throw new Error(`Chrome did not open CDP port ${debugPort}: ${error.message}`);
  }
  return { child, debugPort, profileDir };
}

async function closeChrome(launched) {
  if (!launched) return;
  await stopGroup(launched.child);
  if (chromeChild === launched.child) chromeChild = null;
  try {
    rmSync(launched.profileDir, { recursive: true, force: true });
  } catch {
    // Best effort temp cleanup.
  }
  if (chromeProfileDir === launched.profileDir) chromeProfileDir = null;
}

function auditMetric(lhr, auditId) {
  const audit = lhr.audits[auditId];
  if (!audit) return null;
  if (typeof audit.numericValue === 'number') return audit.numericValue;
  if (typeof audit.score === 'number') return audit.score;
  return null;
}

function scriptTransferBytes(lhr) {
  const summary = lhr.audits['resource-summary']?.details?.items;
  if (Array.isArray(summary)) {
    const script = summary.find((item) => item?.resourceType === 'script');
    if (script && typeof script.transferSize === 'number') {
      return Math.round(script.transferSize);
    }
  }
  const requests = lhr.audits['network-requests']?.details?.items;
  if (!Array.isArray(requests)) return null;
  let total = 0;
  for (const request of requests) {
    const type = String(request?.resourceType ?? '').toLowerCase();
    if (type !== 'script') continue;
    if (typeof request.transferSize === 'number') total += request.transferSize;
    else if (typeof request.transferSize !== 'number' && typeof request.resourceSize === 'number') {
      total += request.resourceSize;
    }
  }
  return Math.round(total);
}

function lcpElementSummary(lhr) {
  // Lighthouse 13.7 replaced `largest-contentful-paint-element` with
  // `lcp-breakdown-insight`; its details are a list holding a subparts table
  // and the LCP node item `{ type: 'node', selector, snippet, nodeLabel }`.
  // Keep the legacy table/node shapes as fallbacks.
  const audits = [
    lhr.audits['lcp-breakdown-insight'],
    lhr.audits['largest-contentful-paint-element'],
  ];
  for (const audit of audits) {
    const items = audit?.details?.items;
    if (!Array.isArray(items) || items.length === 0) continue;
    const candidates = [];
    for (const item of items) {
      if (!item) continue;
      if (item.type === 'node' && item.selector) candidates.push(item);
      if (item.type === 'table' && Array.isArray(item.items)) {
        for (const row of item.items) {
          if (row?.node) candidates.push(row.node);
        }
      }
    }
    const node = candidates.find(
      (candidate) => candidate && (candidate.selector || candidate.snippet),
    );
    if (node) {
      return {
        selector: node.selector ?? null,
        snippet: node.snippet ?? null,
        nodeLabel: node.nodeLabel ?? null,
      };
    }
  }
  return null;
}

function renderBlockingSummary(lhr) {
  const items = lhr.audits['render-blocking-resources']?.details?.items;
  if (!Array.isArray(items)) return [];
  return items.map((item) => ({
    url: item.url ?? null,
    totalBytes: typeof item.totalBytes === 'number' ? item.totalBytes : null,
    wastedMs: typeof item.wastedMs === 'number' ? item.wastedMs : null,
  }));
}

function errorsInConsoleSummary(lhr) {
  const audit = lhr.audits['errors-in-console'];
  const items = Array.isArray(audit?.details?.items) ? audit.details.items : [];
  const passed = audit?.score === 1 || (audit?.score === null && items.length === 0);
  return {
    passed,
    count: items.length,
    messages: items.slice(0, 5).map((item) => {
      const url = item?.sourceLocation?.url ? ` (${item.sourceLocation.url})` : '';
      return `${String(item?.description ?? item?.source ?? '')}${url}`;
    }),
  };
}

async function runLighthouseOnce(url, baseUrl) {
  const launched = await launchChrome();
  try {
    const result = await lighthouse(
      `${baseUrl}${url}`,
      {
        port: launched.debugPort,
        output: 'json',
        logLevel: 'error',
      },
      undefined,
    );
    if (!result?.lhr) throw new Error(`Lighthouse returned no lhr for ${url}`);
    const { lhr } = result;
    const config = lhr.configSettings ?? {};
    if (config.formFactor !== 'mobile') {
      throw new Error(`Expected Lighthouse mobile preset, got formFactor=${config.formFactor}`);
    }
    if (config.throttlingMethod !== 'simulate') {
      throw new Error(`Expected simulated throttling, got ${config.throttlingMethod}`);
    }
    const throttling = config.throttling ?? {};
    if (Number(throttling.cpuSlowdownMultiplier) !== 4) {
      throw new Error(
        `Expected 4x CPU slowdown, got ${throttling.cpuSlowdownMultiplier}`,
      );
    }
    const errors = errorsInConsoleSummary(lhr);
    return {
      lcpMs: auditMetric(lhr, 'largest-contentful-paint'),
      cls: auditMetric(lhr, 'cumulative-layout-shift'),
      tbtMs: auditMetric(lhr, 'total-blocking-time'),
      fcpMs: auditMetric(lhr, 'first-contentful-paint'),
      totalJsBytes: scriptTransferBytes(lhr),
      accessibilityScore: lhr.categories?.accessibility?.score ?? null,
      performanceScore: lhr.categories?.performance?.score ?? null,
      errorsInConsole: errors,
      lcpElement: lcpElementSummary(lhr),
      layoutShifts: layoutShiftSummary(lhr, result.artifacts),
      renderBlocking: renderBlockingSummary(lhr),
      configSettings: {
        formFactor: config.formFactor,
        throttlingMethod: config.throttlingMethod,
        cpuSlowdownMultiplier: throttling.cpuSlowdownMultiplier,
        rttMs: throttling.rttMs,
        throughputKbps: throttling.throughputKbps,
        screenEmulation: config.screenEmulation ?? null,
      },
    };
  } finally {
    await closeChrome(launched);
  }
}

function median(values) {
  const present = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (present.length === 0) return null;
  const sorted = [...present].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

function spreadOf(values) {
  const present = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (present.length === 0) return { min: null, max: null, spread: null };
  const min = Math.min(...present);
  const max = Math.max(...present);
  return { min, max, spread: max - min };
}

function summarizePage(page, runs) {
  const metrics = [
    'lcpMs',
    'cls',
    'tbtMs',
    'totalJsBytes',
    'accessibilityScore',
    'fcpMs',
    'performanceScore',
  ];
  const summary = { runs };
  for (const metric of metrics) {
    const values = runs.map((run) => run[metric]);
    const missing = values.some(
      (value) => typeof value !== 'number' || !Number.isFinite(value),
    );
    if (missing) {
      throw new Error(
        `[lighthouse] missing numeric ${metric} for page ${page.path}: runs=${JSON.stringify(values)} (every run must carry a number; refusing to drop it from the median)`,
      );
    }
    summary[metric] = {
      median: median(values),
      ...spreadOf(values),
      values,
    };
  }
  const consoleRuns = runs.map((run) => run.errorsInConsole);
  summary.errorsInConsole = {
    passed: consoleRuns.every((item) => item.passed),
    count: Math.max(0, ...consoleRuns.map((item) => item.count)),
    messages: consoleRuns.flatMap((item) => item.messages).slice(0, 5),
  };
  return summary;
}

function formatNumber(value, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
  return value.toFixed(digits);
}

function formatSpread(metric, digits = 0) {
  if (!metric || metric.min === null) return 'n/a';
  return `${formatNumber(metric.min, digits)}–${formatNumber(metric.max, digits)} (spread ${formatNumber(metric.spread, digits)})`;
}

function pageLabel(page, cardCount) {
  return page.isHome ? `/ (${cardCount} cards)` : page.label;
}

function formatMedianRange(metric, digits = 0) {
  if (!metric || metric.median === null || metric.min === null) return 'n/a';
  return `${formatNumber(metric.median, digits)} (${formatNumber(metric.min, digits)}-${formatNumber(metric.max, digits)})`;
}

function printTable(summaries, cardCount) {
  log('');
  log(
    'Lighthouse mobile (default mobile preset, simulated 4G, 4x CPU slowdown), median of 3 runs per page',
  );
  log(
    'Page | LCP ms median (min-max) | CLS median (min-max) | TBT ms median (min-max) | JS kB transferred median (min-max) | A11y score | errors-in-console',
  );
  log('---|---|---|---|---|---|---');
  for (const page of PAGES) {
    const summary = summaries[page.id];
    log(
      [
        pageLabel(page, cardCount),
        formatMedianRange(summary.lcpMs),
        formatMedianRange(summary.cls, 3),
        formatMedianRange(summary.tbtMs),
        formatMedianRange(
          {
            median: summary.totalJsBytes.median / 1024,
            min: summary.totalJsBytes.min / 1024,
            max: summary.totalJsBytes.max / 1024,
          },
          1,
        ),
        formatNumber(summary.accessibilityScore.median, 2),
        summary.errorsInConsole.passed
          ? 'pass (0)'
          : `FAIL (${summary.errorsInConsole.count})`,
      ].join(' | '),
    );
  }
}

function evaluateBudget(summaries, budget, cardCount) {
  const failures = [];
  const budgetPages = budget?.pages ?? {};
  const missingBudget = !existsSync(BUDGET_PATH) || !budget;
  if (missingBudget) return { failures, missingBudget };

  for (const page of PAGES) {
    const summary = summaries[page.id];
    const limits = budgetPages[page.path];
    if (!limits) {
      failures.push({
        page: page.path,
        metric: 'budget entry',
        median: 'n/a',
        spread: 'n/a',
        budget: 'missing',
      });
      continue;
    }
    const checkMax = (key, label, digits = 0) => {
      if (typeof limits[key] !== 'number') return;
      const value = summary[key]?.median;
      if (typeof value !== 'number' || value > limits[key]) {
        failures.push({
          page: page.path,
          metric: label,
          median: formatNumber(value, digits),
          spread: formatSpread(summary[key], digits),
          budget: formatNumber(limits[key], digits),
        });
      }
    };
    checkMax('lcpMs', 'LCP ms', 0);
    checkMax('cls', 'CLS', 3);
    checkMax('tbtMs', 'TBT ms', 0);
    checkMax('totalJsBytes', 'total JS bytes', 0);
    if (typeof limits.accessibilityScore === 'number') {
      const value = summary.accessibilityScore?.median;
      if (typeof value !== 'number' || value < limits.accessibilityScore) {
        failures.push({
          page: page.path,
          metric: 'accessibility score',
          median: formatNumber(value, 2),
          spread: formatSpread(summary.accessibilityScore, 2),
          budget: `>= ${formatNumber(limits.accessibilityScore, 2)}`,
        });
      }
    }
    if (limits.errorsInConsole === 0 && !summary.errorsInConsole.passed) {
      failures.push({
        page: page.path,
        metric: 'errors-in-console',
        median: String(summary.errorsInConsole.count),
        spread: 'n/a',
        budget: '0',
      });
    }
  }
  const homeBudget = budgetPages['/'];
  if (homeBudget && typeof homeBudget.fixtureCards === 'number' && cardCount < homeBudget.fixtureCards) {
    log(
      `[lighthouse] fixture note: ${cardCount} cards served at /, budget fixtureCards=${homeBudget.fixtureCards} (50-card fixture state not available; measured what exists, per brief)`,
    );
  }
  return { failures, missingBudget };
}

async function main() {
  installCleanupHandlers();
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const budget = existsSync(BUDGET_PATH)
    ? JSON.parse(readFileSync(BUDGET_PATH, 'utf8'))
    : null;

  log('[lighthouse] starting production server (next start, JB_E2E unset)');
  const server = await startProductionServer();
  log(`[lighthouse] server ready on ${server.baseUrl} (pid ${server.child.pid})`);
  try {
    const cardCount = await measureCardCount(server.baseUrl);
    log(
      `[lighthouse] card count at /: ${cardCount} card(s) served by the fixture${
        cardCount >= 50 ? '' : ' (fewer than the 50-card state requested: using what exists, fixture untouched)'
      }`,
    );
    const summaries = {};
    const rawRuns = {};
    for (const page of PAGES) {
      rawRuns[page.id] = [];
      for (let run = 1; run <= RUNS_PER_PAGE; run += 1) {
        log(`[lighthouse] ${page.path} run ${run}/${RUNS_PER_PAGE}`);
        const measured = await runLighthouseOnce(page.path, server.baseUrl);
        rawRuns[page.id].push(measured);
        log(
          `[lighthouse] ${page.path} run ${run}: LCP=${formatNumber(measured.lcpMs)} ms CLS=${formatNumber(measured.cls, 3)} TBT=${formatNumber(measured.tbtMs)} ms JS=${formatNumber(measured.totalJsBytes)} B a11y=${formatNumber(measured.accessibilityScore, 2)} consoleErrors=${measured.errorsInConsole.count}`,
        );
        // Permanent diagnostic: name the shifts in the CI log; the full list is in report.json.
        if (measured.cls > 0.01) {
          for (const line of describeShifts(measured.layoutShifts)) {
            log(`[lighthouse]   layout shift ${line}`);
          }
        }
      }
      summaries[page.id] = summarizePage(page, rawRuns[page.id]);
    }

    printTable(summaries, cardCount);
    if (cardCount < 50) {
      log(
        `[lighthouse] AC-R1 measured with ${cardCount} cards, not 50 (50-card state unproven)`,
      );
    }
    log('');
    log('Detailed medians and spreads:');
    for (const page of PAGES) {
      const summary = summaries[page.id];
      log(
        `  ${page.path}: LCP ${formatNumber(summary.lcpMs.median)} ms (${formatSpread(summary.lcpMs)}), CLS ${formatNumber(summary.cls.median, 3)} (${formatSpread(summary.cls, 3)}), TBT ${formatNumber(summary.tbtMs.median)} ms (${formatSpread(summary.tbtMs)}), JS ${formatNumber(summary.totalJsBytes.median)} B (${formatSpread(summary.totalJsBytes)}), a11y ${formatNumber(summary.accessibilityScore.median, 2)}`,
      );
    }

    const homeSummary = summaries.home;
    if (
      typeof homeSummary.lcpMs.median === 'number' &&
      homeSummary.lcpMs.median > 1500
    ) {
      log('');
      log('[lighthouse] / did not meet the AC-R1 1,500 ms LCP budget in the lab. Trace causes:');
      const firstRun = rawRuns.home[0];
      log(`  1. LCP element: ${JSON.stringify(firstRun.lcpElement)}`);
      log(
        `  2. Render-blocking resources (${firstRun.renderBlocking.length}): ${JSON.stringify(firstRun.renderBlocking)}`,
      );
      log(
        `  3. JS: ${formatNumber(firstRun.totalJsBytes)} B transferred across runs median ${formatNumber(homeSummary.totalJsBytes.median)} B`,
      );
    }

    const verdict = evaluateBudget(summaries, budget, cardCount);
    const report = {
      generatedAt: new Date().toISOString(),
      preset: 'lighthouse mobile default (mobile emulation, simulated 4G, 4x CPU slowdown)',
      runsPerPage: RUNS_PER_PAGE,
      judge: 'median',
      seam: 'off (GET /api/__e2e/state -> 404)',
      cardCountAtHome: cardCount,
      page: {
        home: '/',
        companies: '/companies',
        about: '/about',
        jobOpen: '/jobs/p1-senior-product-designer',
      },
      pages: summaries,
      budget: budget
        ? { path: 'lighthouse-budget.json', missing: false, failures: verdict.failures }
        : { path: 'lighthouse-budget.json', missing: true, failures: [] },
    };
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    log(`[lighthouse] report written to ${OUTPUT_PATH}`);

    if (verdict.missingBudget) {
      log(
        '[lighthouse] lighthouse-budget.json is missing: measurement-only run (no budget judged). Set the budget from these medians and run again.',
      );
      return;
    }
    if (verdict.failures.length > 0) {
      log('');
      log(`[lighthouse] BUDGET FAILED (${verdict.failures.length}):`);
      for (const failure of verdict.failures) {
        log(
          `  FAIL ${failure.page} ${failure.metric}: median=${failure.median}, spread=${failure.spread}, budget=${failure.budget}`,
        );
      }
      process.exitCode = 1;
      return;
    }
    if (cardCount < 50) {
      log(
        `[lighthouse] budget passed (all medians within budget); AC-R1 measured with ${cardCount} cards, not 50 (50-card state unproven)`,
      );
    } else {
      log('[lighthouse] budget passed (all medians within budget)');
    }
  } finally {
    await stopByPid(server.child);
    if (serverChild === server.child) serverChild = null;
  }
}

try {
  await main();
} catch (error) {
  console.error(`[lighthouse] ${error?.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await cleanup();
}
