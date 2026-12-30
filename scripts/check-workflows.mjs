#!/usr/bin/env node
// Row D17: public-repo safety rules for `.github/workflows/*.yml` (docs/repo-cleanup.md "Actions on GitHub",
// docs/briefs/row-d17.md item 3). Plain node, no network, no secrets read: reads the tracked workflow files,
// docs/workflow-names.md and exits 1 if any rule fails. The same function is
// imported by tests/workflows.test.ts so the CI gate and the test suite cannot drift apart.
//
// Local dry check: `npm run check:workflows` (or `node scripts/check-workflows.mjs`).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

// The public repository name lives here once: workflows guard on REPO_GUARD and the tests import it.
export const REPO_NAME = 'lfcanton/ancora-so';
export const REPO_GUARD = `github.repository == '${REPO_NAME}'`;
export const SCHEDULED_FILES = ['ingest.yml', 'purge.yml', 'report.yml'];
export const REQUIRED_FILES = ['ci.yml', 'ingest.yml', 'purge.yml', 'report.yml'];
export const EXPECTED_SECRETS = ['DATABASE_URL', 'BLOB_READ_WRITE_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'REVALIDATE_SECRET'];
// Optional secrets are allowed only in the ingest.yml publish step's "Run publish" env; they are not required to be wired.
export const OPTIONAL_SECRETS = ['VERCEL_AUTOMATION_BYPASS_SECRET'];
export const SECRET_ENV_KEYS = new Set([...EXPECTED_SECRETS, ...OPTIONAL_SECRETS]);
export const EXPECTED_VARS = ['ALLOW_REMOTE_DB', 'SNAPSHOT_REVALIDATE_URL'];
export const VAR_ENV_KEYS = new Set(EXPECTED_VARS);
export const EXPECTED_CRONS = {
  'ingest.yml': '7 */2 * * *',
  'purge.yml': '17 3 * * *',
  'report.yml': '23 7 * * 1',
};
// GitHub context availability (docs: "Contexts" availability table), encoded for the checks below.
export const CONTEXT_TABLE = {
  jobEnv: ['github', 'needs', 'strategy', 'matrix', 'vars', 'secrets', 'inputs'],
  jobIf: ['github', 'needs', 'vars', 'inputs'],
  stepEnv: ['github', 'needs', 'strategy', 'matrix', 'vars', 'secrets', 'inputs', 'env', 'job', 'steps', 'runner'],
};
// Ingest fires every even hour at :07; a run's work (shards and publish) can last up to 45 minutes.
export const INGEST_WINDOW_MINUTES = 45;
export const COLLISION_WEEKS = 8;
// A Saturday before the first Monday of the D17 check (patterns repeat weekly, so any 8-week window is representative).
export const COLLISION_REFERENCE = new Date('2026-12-26T00:00:00Z');
export const FORBIDDEN_TRIGGERS = new Set(['pull_request_target', 'workflow_run']);
const ALLOWED_ACTION_PREFIX = 'actions/';
const PIN_TODO = 'TODO pin SHA (needs network)';
const CRON_RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

/**
 * @typedef {{ name: string, text: string }} WorkflowSource
 * @typedef {{ workflowNames?: string }} CheckContext
 * @typedef {{ errors: string[], checked: string[] }} CheckResult
 */

/**
 * Expands one five-field cron expression into numeric sets; throws on malformed fields.
 * @param {string} expression
 * @returns {{ expression: string, minutes: Set<number>, hours: Set<number>, daysOfMonth: Set<number>, months: Set<number>, daysOfWeek: Set<number> }}
 */
export function parseCron(expression) {
  const fields = String(expression).trim().split(/\s+/);
  if (fields.length !== 5) throw new Error(`expected 5 cron fields, got ${fields.length}`);
  const expanded = fields.map((field, index) => expandCronField(field, CRON_RANGES[index]));
  const daysOfWeek = new Set(expanded[4]);
  // Cron accepts 7 as Sunday as well as 0.
  if (daysOfWeek.has(7)) {
    daysOfWeek.delete(7);
    daysOfWeek.add(0);
  }
  return {
    expression: String(expression).trim(),
    minutes: expanded[0],
    hours: expanded[1],
    daysOfMonth: expanded[2],
    months: expanded[3],
    daysOfWeek,
  };
}

/**
 * @param {Date} date
 * @param {ReturnType<typeof parseCron>} cron
 * @returns {boolean}
 */
function cronMatches(date, cron) {
  return (
    cron.minutes.has(date.getUTCMinutes()) &&
    cron.hours.has(date.getUTCHours()) &&
    cron.daysOfMonth.has(date.getUTCDate()) &&
    cron.months.has(date.getUTCMonth() + 1) &&
    cron.daysOfWeek.has(date.getUTCDay())
  );
}

/**
 * Every fire time of a cron expression in `[from, from + weeks)`, in UTC.
 * @param {string} expression
 * @param {Date} [from]
 * @param {number} [weeks]
 * @returns {Date[]}
 */
export function fireTimes(expression, from = COLLISION_REFERENCE, weeks = COLLISION_WEEKS) {
  const cron = parseCron(expression);
  const start = new Date(Math.ceil(from.getTime() / 60_000) * 60_000);
  const end = from.getTime() + weeks * 7 * 24 * 60 * 60_000;
  const out = [];
  for (let time = start.getTime(); time < end; time += 60_000) {
    const date = new Date(time);
    if (cronMatches(date, cron)) out.push(date);
  }
  return out;
}

/**
 * Non-ingest fire times that start inside an ingest window (`[ingest start, ingest start + INGEST_WINDOW_MINUTES)`).
 * @param {string} expression
 * @param {string} [ingestExpression]
 * @param {Date} [from]
 * @param {number} [weeks]
 * @returns {Date[]}
 */
export function ingestWindowCollisions(expression, ingestExpression = EXPECTED_CRONS['ingest.yml'], from = COLLISION_REFERENCE, weeks = COLLISION_WEEKS) {
  const windowMs = INGEST_WINDOW_MINUTES * 60_000;
  const ingestStarts = fireTimes(ingestExpression, from, weeks);
  return fireTimes(expression, from, weeks).filter((start) =>
    ingestStarts.some((ingestStart) => start.getTime() >= ingestStart.getTime() && start.getTime() < ingestStart.getTime() + windowMs),
  );
}

/**
 * Context names used as `name.` or `name[` inside `${{ ... }}` expressions (or the whole string for an if: without braces).
 * @param {unknown} value
 * @param {{ rawIf?: boolean }} [options]
 * @returns {Set<string>}
 */
export function contextNamesIn(value, options = {}) {
  const text = String(value ?? '');
  const expressions = [];
  for (const match of text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) expressions.push(match[1]);
  if (expressions.length === 0 && options.rawIf) expressions.push(text);
  const names = new Set();
  for (const expression of expressions) {
    for (const match of expression.matchAll(/(?<![A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_-]*)\s*(?:\.|\[)/g)) names.add(match[1]);
  }
  return names;
}

/**
 * @param {string} field
 * @param {number[]} range
 * @returns {Set<number>}
 */
function expandCronField(field, range) {
  const [min, max] = range;
  const out = new Set();
  for (const part of field.split(',')) {
    const stepMatch = /^(.*)\/(\d+)$/.exec(part);
    const step = stepMatch ? Number(stepMatch[2]) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error(`invalid cron step in "${field}"`);
    const base = stepMatch ? stepMatch[1] : part;
    let start;
    let end;
    if (base === '*') {
      start = min;
      end = max;
    } else if (/^\d+-\d+$/.test(base)) {
      const [a, b] = base.split('-').map(Number);
      start = a;
      end = b;
    } else if (/^\d+$/.test(base)) {
      start = Number(base);
      end = stepMatch ? max : start;
    } else {
      throw new Error(`invalid cron field "${field}"`);
    }
    if (start < min || end > max || start > end) throw new Error(`cron field "${field}" out of range ${min}-${max}`);
    for (let value = start; value <= end; value += step) out.add(value);
  }
  return out;
}

/**
 * @param {string} value
 * @returns {string}
 */
function normalizeIf(value) {
  return String(value ?? '')
    .replace(/\$\{\{/g, ' ')
    .replace(/\}\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {Record<string, unknown>} doc
 * @returns {Record<string, unknown>}
 */
function triggersOf(doc) {
  const on = doc.on !== undefined ? doc.on : doc.true;
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((key) => [String(key), null]));
  if (on !== null && typeof on === 'object') return on;
  return {};
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function permissionVerdict(value) {
  if (value === undefined) return 'missing';
  if (value === null) return 'ok';
  if (typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  for (const level of Object.values(value)) {
    if (level === 'read' || level === 'none') continue;
    if (level === 'write') return 'write';
    return 'invalid';
  }
  return 'ok';
}

/**
 * @param {string} text
 * @param {string} jobName
 * @returns {string}
 */
function jobRawBlock(text, jobName) {
  const lines = text.split('\n');
  const header = new RegExp(`^ {2}${jobName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*$`);
  const start = lines.findIndex((line) => header.test(line));
  if (start < 0) return '';
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^ {0,2}[A-Za-z0-9_-]+:/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/**
 * @param {unknown} node
 * @param {(text: string) => void} visit
 */
function walkStrings(node, visit) {
  if (typeof node === 'string') {
    visit(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) walkStrings(item, visit);
    return;
  }
  if (node !== null && typeof node === 'object') {
    for (const value of Object.values(node)) walkStrings(value, visit);
  }
}

/**
 * Parses the `kind | name | where it is set | note` table of docs/workflow-names.md.
 * @param {string} text
 * @returns {{ secrets: Set<string>, variables: Set<string> }}
 */
export function parseWorkflowNames(text) {
  const secrets = new Set();
  const variables = new Set();
  for (const line of String(text).split('\n')) {
    if (!line.trimStart().startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const kind = cells[0].toLowerCase();
    const name = /^`([A-Z][A-Z0-9_]*)`$/.exec(cells[1])?.[1];
    if (!name) continue;
    if (kind === 'secret') secrets.add(name);
    else if (kind === 'variable') variables.add(name);
  }
  return { secrets, variables };
}

/**
 * @param {WorkflowSource[]} workflows
 * @param {CheckContext} [context]
 * @returns {CheckResult}
 */
export function checkWorkflowSet(workflows, context = {}) {
  const errors = [];
  const checked = [];
  const names = workflows.map((workflow) => workflow.name);
  for (const required of REQUIRED_FILES) {
    if (!names.includes(required)) errors.push(`missing required workflow file .github/workflows/${required}`);
  }
  const usedSecrets = new Set();
  const usedVars = new Set();
  /** @type {{ file: string, expression: string, minutes: Set<number> }[]} */
  const crons = [];
  const documented = parseWorkflowNames(context.workflowNames ?? '');

  /** @type {Map<string, { doc: Record<string, unknown>, text: string }>} */
  const parsed = new Map();

  for (const workflow of workflows) {
    const { name: file, text } = workflow;
    checked.push(file);
    const fail = (/** @type {string} */ message) => errors.push(`${file}: ${message}`);
    let doc;
    try {
      doc = parse(text);
    } catch (error) {
      fail(`invalid YAML: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
      fail('workflow is not a YAML mapping');
      continue;
    }
    parsed.set(file, { doc, text });

    // Every workflow has top-level read-only permissions; a job may raise them only with a `# why:` comment.
    const topPermissions = permissionVerdict(doc.permissions);
    if (topPermissions === 'missing') fail('missing top-level permissions');
    else if (topPermissions === 'write') fail('top-level permissions must be read-only');
    else if (topPermissions !== 'ok') fail('top-level permissions is not a mapping of read/none scopes');

    const triggers = triggersOf(doc);
    const triggerNames = Object.keys(triggers);
    for (const triggerName of triggerNames) {
      if (FORBIDDEN_TRIGGERS.has(triggerName)) fail(`trigger "${triggerName}" is forbidden`);
    }

    // Every `uses:` is actions/* or a full 40-hex commit SHA; a tag-only actions/* reference needs the TODO comment.
    text.split('\n').forEach((line, index) => {
      const match = /^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)['"]?(?:\s+#\s*(.*))?$/.exec(line);
      if (!match) return;
      const target = match[1];
      const comment = match[2] ?? '';
      const at = target.lastIndexOf('@');
      if (at <= 0) {
        fail(`line ${index + 1}: uses "${target}" has no @ref`);
        return;
      }
      const action = target.slice(0, at);
      const ref = target.slice(at + 1);
      const isSha = /^[0-9a-f]{40}$/.test(ref);
      if (isSha) return;
      if (!action.startsWith(ALLOWED_ACTION_PREFIX)) {
        fail(`line ${index + 1}: "${target}" must be actions/* or pinned to a full 40-hex commit SHA`);
        return;
      }
      if (!comment.includes(PIN_TODO)) {
        fail(`line ${index + 1}: "${target}" is tag-only and lacks "# ${PIN_TODO}"`);
      }
    });

    // Secret/variable references anywhere in strings, and the subset inside env: maps.
    const allSecretRefs = [];
    const allVarRefs = [];
    walkStrings(doc, (value) => {
      for (const match of value.matchAll(/\bsecrets\.([A-Z0-9_]+)/g)) allSecretRefs.push(match[1]);
      for (const match of value.matchAll(/\bvars\.([A-Z0-9_]+)/g)) allVarRefs.push(match[1]);
    });

    const usesSecrets = allSecretRefs.length > 0;
    if (usesSecrets) {
      for (const triggerName of triggerNames) {
        if (triggerName === 'pull_request' || triggerName === 'pull_request_target' || triggerName === 'push') {
          fail(`workflow uses secrets but has a "${triggerName}" trigger`);
        }
      }
    }

    const scheduled = Object.hasOwn(triggers, 'schedule');
    if (scheduled) {
      const concurrency = doc.concurrency;
      if (concurrency === undefined || concurrency === null) fail('scheduled workflow lacks concurrency');
      else if (typeof concurrency !== 'object' || Array.isArray(concurrency) || typeof concurrency.group !== 'string' || concurrency.group.trim() === '') {
        fail('scheduled workflow concurrency needs a group');
      } else if (concurrency['cancel-in-progress'] !== false) {
        fail('scheduled workflow concurrency must set cancel-in-progress: false');
      }
      const schedule = triggers.schedule;
      const entries = Array.isArray(schedule) ? schedule : [];
      if (entries.length === 0) fail('schedule trigger has no cron entries');
      for (const entry of entries) {
        const expression = entry !== null && typeof entry === 'object' ? entry.cron : undefined;
        if (typeof expression !== 'string') {
          fail('schedule entry has no cron string');
          continue;
        }
        try {
          const cron = parseCron(expression);
          crons.push({ file, expression: cron.expression, minutes: cron.minutes });
        } catch (error) {
          fail(`cron "${expression}" does not parse: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (Object.hasOwn(EXPECTED_CRONS, file)) {
        const expectedKeys = ['schedule', 'workflow_dispatch'];
        if ([...triggerNames].sort().join(',') !== expectedKeys.sort().join(',')) {
          fail(`triggers must be exactly ${expectedKeys.join(' and ')} (got ${triggerNames.join(', ')})`);
        }
        const firstCron = entries[0] && typeof entries[0] === 'object' ? entries[0].cron : undefined;
        if (firstCron !== EXPECTED_CRONS[file]) fail(`cron must be "${EXPECTED_CRONS[file]}" (got ${JSON.stringify(firstCron)})`);
      }
    }

    const envRefs = [];
    const jobMap = doc.jobs;
    if (jobMap === null || typeof jobMap !== 'object' || Array.isArray(jobMap)) {
      fail('workflow has no jobs mapping');
      continue;
    }
    const workflowEnvNames = new Set();
    /**
     * @param {string} location
     * @param {unknown} env
     * @param {Set<string>} envNames
     * @param {'workflow' | 'job' | 'step'} position
     * @param {Set<string>} [allowedOptionalSecrets]
     */
    const checkEnv = (location, env, envNames, position, allowedOptionalSecrets = new Set()) => {
      if (env === undefined || env === null) return;
      if (typeof env !== 'object' || Array.isArray(env)) {
        fail(`${location}: env is not a mapping`);
        return;
      }
      for (const [key, rawValue] of Object.entries(env)) {
        envNames.add(key);
        if (OPTIONAL_SECRETS.includes(key) && !allowedOptionalSecrets.has(key)) {
          fail(`${location}: env ${key} is only allowed in the publish step of ingest.yml`);
        }
        if (typeof rawValue !== 'string') {
          fail(`${location}: env ${key} is not a string`);
          continue;
        }
        const value = rawValue.trim();
        const allowedContexts = position === 'job' ? CONTEXT_TABLE.jobEnv : position === 'step' ? CONTEXT_TABLE.stepEnv : null;
        if (allowedContexts !== null) {
          for (const contextName of contextNamesIn(value)) {
            if (!allowedContexts.includes(contextName)) {
              fail(`${location}: context "${contextName}" is not available in ${position}-level env (allowed: ${allowedContexts.join(', ')})`);
            }
          }
        }
        if (position !== 'step' && /\b(?:secrets|vars)\./.test(value)) {
          fail(`${location}: secrets and vars must be in the env of the step that runs the npm script, not ${position}-level env`);
        }
        for (const match of value.matchAll(/\bsecrets\.([A-Z0-9_]+)/g)) {
          envRefs.push(['secrets', match[1]]);
          usedSecrets.add(match[1]);
          if (!SECRET_ENV_KEYS.has(key)) fail(`${location}: env ${key} must not read secrets.${match[1]}`);
          else if (match[1] !== key) fail(`${location}: env ${key} must read secrets.${key}, not secrets.${match[1]}`);
        }
        for (const match of value.matchAll(/\bvars\.([A-Z0-9_]+)/g)) {
          envRefs.push(['vars', match[1]]);
          usedVars.add(match[1]);
          if (!VAR_ENV_KEYS.has(key)) fail(`${location}: env ${key} must not read vars.${match[1]}`);
          else if (match[1] !== key) fail(`${location}: env ${key} must read vars.${key}, not vars.${match[1]}`);
        }
        if (key === 'ALLOW_REMOTE_DB' && value !== '${{ vars.ALLOW_REMOTE_DB }}') {
          fail(`${location}: ALLOW_REMOTE_DB must be vars.ALLOW_REMOTE_DB (a repository variable, never a secret)`);
        } else if (SECRET_ENV_KEYS.has(key) && value !== `\${{ secrets.${key} }}`) {
          fail(`${location}: ${key} must be \${{ secrets.${key} }}`);
        } else if (VAR_ENV_KEYS.has(key) && key !== 'ALLOW_REMOTE_DB' && value !== `\${{ vars.${key} }}`) {
          fail(`${location}: ${key} must be \${{ vars.${key} }}`);
        }
      }
    };

    checkEnv('workflow env', doc.env, workflowEnvNames, 'workflow');

    for (const [jobName, rawJob] of Object.entries(jobMap)) {
      if (rawJob === null || typeof rawJob !== 'object' || Array.isArray(rawJob)) {
        fail(`job ${jobName} is not a mapping`);
        continue;
      }
      const job = rawJob;
      if (job['runs-on'] !== 'ubuntu-latest') fail(`job ${jobName} must run on ubuntu-latest`);
      const timeout = job['timeout-minutes'];
      if (!Number.isInteger(timeout) || timeout < 1 || timeout > 360) fail(`job ${jobName} needs an integer timeout-minutes from 1 to 360`);
      if (usesSecrets) {
        const guard = normalizeIf(job.if);
        if (!guard.includes(REPO_GUARD)) fail(`job ${jobName} must be guarded by if: ${REPO_GUARD}`);
        if (guard.includes('||')) fail(`job ${jobName} if: must not use || (it can bypass the repository guard)`);
      }
      for (const contextName of contextNamesIn(job.if, { rawIf: true })) {
        if (!CONTEXT_TABLE.jobIf.includes(contextName)) {
          fail(`job ${jobName} if: context "${contextName}" is not available in a job-level if (allowed: ${CONTEXT_TABLE.jobIf.join(', ')})`);
        }
      }
      if (job.permissions !== undefined) {
        const verdict = permissionVerdict(job.permissions);
        if (verdict === 'write') {
          if (!/#\s*why:/i.test(jobRawBlock(text, jobName))) fail(`job ${jobName} raises permissions without a "# why:" comment`);
        } else if (verdict !== 'ok') {
          fail(`job ${jobName} has invalid permissions (use read or none)`);
        }
      }
      const jobEnvNames = new Set();
      checkEnv(`job ${jobName} env`, job.env, jobEnvNames, 'job');
      const steps = job.steps;
      if (!Array.isArray(steps) || steps.length === 0) {
        fail(`job ${jobName} has no steps`);
        continue;
      }
      let hasNpmCi = false;
      let hasCheckout = false;
      const pinnedPublishStep = file === 'ingest.yml' && jobName === 'publish' ? findRunStep(job, /npm run publish/) : undefined;
      steps.forEach((rawStep, stepIndex) => {
        if (rawStep === null || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
          fail(`job ${jobName} step ${stepIndex} is not a mapping`);
          return;
        }
        const step = rawStep;
        const label = typeof step.name === 'string' ? `${jobName}/${step.name}` : `${jobName}/step ${stepIndex + 1}`;
        const stepEnvNames = new Set([...workflowEnvNames, ...jobEnvNames]);
        const allowedOptionalSecrets = new Set();
        if (step === pinnedPublishStep) {
          for (const secretName of OPTIONAL_SECRETS) allowedOptionalSecrets.add(secretName);
        }
        checkEnv(`${label} env`, step.env, stepEnvNames, 'step', allowedOptionalSecrets);
        if (step.env !== null && typeof step.env === 'object' && !Array.isArray(step.env)) {
          const carriesSecret = Object.values(step.env).some((value) => typeof value === 'string' && /\b(?:secrets|vars)\./.test(value));
          if (carriesSecret && !(typeof step.run === 'string' && /\bnpm run\s/.test(step.run))) {
            fail(`${label}: secrets and vars may only be in the env of the step that runs the npm script`);
          }
        }
        const uses = typeof step.uses === 'string' ? step.uses : '';
        const withMap = step.with !== null && typeof step.with === 'object' && !Array.isArray(step.with) ? step.with : {};
        if (uses.startsWith('actions/checkout@')) {
          hasCheckout = true;
          if (withMap['persist-credentials'] !== false) fail(`${label}: actions/checkout must set persist-credentials: false`);
        }
        if (uses.startsWith('actions/setup-node@')) {
          if (String(withMap['node-version']) !== '24') fail(`${label}: actions/setup-node must use node-version 24`);
          if (withMap.cache !== 'npm') fail(`${label}: actions/setup-node must set cache: npm`);
        }
        if (typeof step.run !== 'string') return;
        const script = step.run;
        if (script.trim() === 'npm ci') hasNpmCi = true;
        if (/\bsecrets\./.test(script)) fail(`${label}: secrets.* is not allowed inside run:; pass secrets through env:`);
        if (/\bset\s+[-+][A-Za-z]*x\b/.test(script) || /\bset\s+-o\s+xtrace\b/.test(script)) fail(`${label}: set -x is forbidden`);
        if (/\bnpm\s+(?:install|i|add|update)\b/.test(script)) fail(`${label}: use npm ci only, not npm install/i/add/update`);
        if (/\b(?:yarn|pnpm)\b/.test(script)) fail(`${label}: use npm only`);
        for (const rawLine of script.split('\n')) {
          if (!/\becho\b/.test(rawLine)) continue;
          if (/\$\{\{/.test(rawLine)) fail(`${label}: echo of an expression/env value`);
          if (/\$\{?(?:secrets|vars|env)\./.test(rawLine)) fail(`${label}: echo of an env expression`);
          for (const envName of stepEnvNames) {
            if (new RegExp(`\\$(?:\\{)?${envName}\\b`).test(rawLine)) fail(`${label}: echo of env value ${envName}`);
          }
        }
      });
      if (hasCheckout && !hasNpmCi) fail(`job ${jobName}: checkout without a plain "npm ci" step`);
    }

    if (allSecretRefs.length !== envRefs.filter(([kind]) => kind === 'secrets').length) {
      fail('secrets.* may appear only in env: values');
    }
    if (allVarRefs.length !== envRefs.filter(([kind]) => kind === 'vars').length) {
      fail('vars.* may appear only in env: values');
    }
  }

  // Every referenced secret/variable name is a row of docs/workflow-names.md of the right kind.
  for (const secretName of usedSecrets) {
    if (!SECRET_ENV_KEYS.has(secretName)) errors.push(`secrets.${secretName} is not a secret name this repo uses`);
    if (!documented.secrets.has(secretName)) errors.push(`secrets.${secretName} is not listed as a secret in docs/workflow-names.md`);
  }
  for (const varName of usedVars) {
    if (!EXPECTED_VARS.includes(varName)) errors.push(`vars.${varName} is not a variable name this repo uses`);
    if (!documented.variables.has(varName)) errors.push(`vars.${varName} is not listed as a variable in docs/workflow-names.md`);
  }
  for (const required of EXPECTED_SECRETS) if (!usedSecrets.has(required)) errors.push(`secrets.${required} is never wired into a workflow`);
  for (const required of EXPECTED_VARS) if (!usedVars.has(required)) errors.push(`vars.${required} is never wired into a workflow`);

  // Scheduled crons must not share a minute, and no non-ingest cron may start inside an ingest window.
  for (let i = 0; i < crons.length; i += 1) {
    for (let j = i + 1; j < crons.length; j += 1) {
      const shared = [...crons[i].minutes].filter((minute) => crons[j].minutes.has(minute));
      if (shared.length > 0) {
        errors.push(`${crons[i].file} and ${crons[j].file} collide at minute(s) ${shared.join(', ')}`);
      }
    }
  }
  const ingestCron = EXPECTED_CRONS['ingest.yml'];
  for (const cron of crons) {
    if (cron.file === 'ingest.yml' && cron.expression === ingestCron) continue;
    const hits = ingestWindowCollisions(cron.expression, ingestCron);
    if (hits.length > 0) {
      errors.push(
        `${cron.file}: cron "${cron.expression}" starts inside an ingest window (ingest start + ${INGEST_WINDOW_MINUTES} min): ${hits[0].toISOString()}`,
      );
    }
  }

  checkIngest(parsed.get('ingest.yml'), errors);
  checkPurge(parsed.get('purge.yml'), errors);
  checkReport(parsed.get('report.yml'), errors);

  return { errors, checked };
}

/**
 * @param {{ doc: Record<string, unknown>, text: string } | undefined} entry
 * @param {string[]} errors
 */
function checkIngest(entry, errors) {
  if (!entry) return;
  const fail = (/** @type {string} */ message) => errors.push(`ingest.yml: ${message}`);
  const jobs = /** @type {Record<string, any>} */ (entry.doc.jobs ?? {});
  for (const name of ['plan', 'ingest', 'publish']) if (!jobs[name]) fail(`missing job ${name}`);
  if (!jobs.plan || !jobs.ingest || !jobs.publish) return;

  const planOutputs = jobs.plan.outputs ?? {};
  if (String(planOutputs.matrix ?? '').trim() !== '${{ steps.plan.outputs.matrix }}') fail('plan job must expose outputs.matrix from steps.plan.outputs.matrix');
  if (String(planOutputs['shard-count'] ?? '').trim() !== '${{ steps.plan.outputs.shard-count }}') fail('plan job must expose outputs.shard-count from steps.plan.outputs.shard-count');
  const planStep = Array.isArray(jobs.plan.steps) ? jobs.plan.steps.find((/** @type {any} */ step) => step && step.id === 'plan') : undefined;
  if (!planStep) fail('plan job needs a step with id: plan');
  else {
    const script = String(planStep.run ?? '');
    if (!/npm run plan:shards/.test(script)) fail('plan step must run npm run plan:shards');
    if (!/JSON\.parse/.test(script)) fail('plan step must parse the JSON line');
    if (!/GITHUB_OUTPUT/.test(script)) fail('plan step must write matrix/shard-count to GITHUB_OUTPUT');
    for (const key of ['DATABASE_URL', 'ALLOW_REMOTE_DB']) {
      if (!(key in (planStep.env ?? {}))) fail(`plan step env is missing ${key}`);
    }
  }

  const ingest = jobs.ingest;
  const needs = Array.isArray(ingest.needs) ? ingest.needs : [ingest.needs];
  if (!needs.includes('plan')) fail('ingest job must need plan');
  if (ingest.strategy?.['fail-fast'] !== false) fail('ingest strategy must set fail-fast: false');
  const matrixShard = String(ingest.strategy?.matrix?.shard ?? '');
  if (!/fromJson\(needs\.plan\.outputs\.matrix\)/.test(matrixShard)) fail('ingest matrix.shard must be fromJson(needs.plan.outputs.matrix)');
  if (ingest['timeout-minutes'] !== 20) fail('ingest job timeout-minutes must be 20');
  const ingestStep = findRunStep(ingest, /npm run ingest/);
  if (!ingestStep) fail('ingest job must run npm run ingest');
  else {
    for (const [key, expected] of [
      ['DATABASE_URL', '${{ secrets.DATABASE_URL }}'],
      ['ALLOW_REMOTE_DB', '${{ vars.ALLOW_REMOTE_DB }}'],
      ['RUN_ID', '${{ github.run_id }}-${{ github.run_attempt }}'],
      ['SHARD_INDEX', '${{ matrix.shard }}'],
      ['SHARD_COUNT', '${{ needs.plan.outputs.shard-count }}'],
    ]) {
      if (String(ingestStep.env?.[key] ?? '').trim() !== expected) fail(`ingest step env ${key} must be ${expected}`);
    }
    if (!/GITHUB_STEP_SUMMARY/.test(String(ingestStep.run ?? ''))) fail('ingest job must write its JSON summary to GITHUB_STEP_SUMMARY');
  }

  const publish = jobs.publish;
  const publishNeeds = Array.isArray(publish.needs) ? publish.needs : [publish.needs];
  if (!publishNeeds.includes('plan') || !publishNeeds.includes('ingest')) fail('publish job must need both plan and ingest');
  const publishIf = normalizeIf(publish.if);
  if (!publishIf.includes('!cancelled()')) fail('publish job if must include !cancelled()');
  if (!publishIf.includes("needs.plan.result == 'success'")) fail('publish job if must require needs.plan.result == success');
  if (!publishIf.includes(REPO_GUARD)) fail(`publish job if must include ${REPO_GUARD}`);
  if (publish['timeout-minutes'] !== 20) fail('publish job timeout-minutes must be 20');
  const publishStep = findRunStep(publish, /npm run publish/);
  if (!publishStep) fail('publish job must run npm run publish');
  else {
    for (const [key, expected] of [
      ['DATABASE_URL', '${{ secrets.DATABASE_URL }}'],
      ['ALLOW_REMOTE_DB', '${{ vars.ALLOW_REMOTE_DB }}'],
      ['BLOB_READ_WRITE_TOKEN', '${{ secrets.BLOB_READ_WRITE_TOKEN }}'],
      ['KV_REST_API_URL', '${{ secrets.KV_REST_API_URL }}'],
      ['KV_REST_API_TOKEN', '${{ secrets.KV_REST_API_TOKEN }}'],
      ['REVALIDATE_SECRET', '${{ secrets.REVALIDATE_SECRET }}'],
      ['SNAPSHOT_REVALIDATE_URL', '${{ vars.SNAPSHOT_REVALIDATE_URL }}'],
      ['SNAPSHOT_DIR', '${{ runner.temp }}/ancora-snapshot'],
    ]) {
      if (String(publishStep.env?.[key] ?? '').trim() !== expected) fail(`publish step env ${key} must be ${expected}`);
    }
    const publishRun = String(publishStep.run ?? '');
    if (!/case "\$code" in/.test(publishRun)) fail('publish job must map the CLI exit codes');
    if (!/exit 3/.test(publishRun) || !/exit 4/.test(publishRun)) fail('publish job must keep exit 3 (budget stop) and exit 4 (quota) red');
  }
}

/**
 * @param {{ doc: Record<string, unknown>, text: string } | undefined} entry
 * @param {string[]} errors
 */
function checkPurge(entry, errors) {
  if (!entry) return;
  const fail = (/** @type {string} */ message) => errors.push(`purge.yml: ${message}`);
  const jobs = /** @type {Record<string, any>} */ (entry.doc.jobs ?? {});
  if (!jobs.purge) {
    fail('missing job purge');
    return;
  }
  const step = findRunStep(jobs.purge, /npm run purge/);
  if (!step) fail('purge job must run npm run purge');
  else {
    for (const [key, expected] of [
      ['DATABASE_URL', '${{ secrets.DATABASE_URL }}'],
      ['ALLOW_REMOTE_DB', '${{ vars.ALLOW_REMOTE_DB }}'],
    ]) {
      if (String(step.env?.[key] ?? '').trim() !== expected) fail(`purge step env ${key} must be ${expected}`);
    }
  }
}

/**
 * @param {{ doc: Record<string, unknown>, text: string } | undefined} entry
 * @param {string[]} errors
 */
function checkReport(entry, errors) {
  if (!entry) return;
  const fail = (/** @type {string} */ message) => errors.push(`report.yml: ${message}`);
  const jobs = /** @type {Record<string, any>} */ (entry.doc.jobs ?? {});
  if (!jobs.report) {
    fail('missing job report');
    return;
  }
  const job = jobs.report;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  const freshnessIndex = steps.findIndex((/** @type {any} */ step) => typeof step?.run === 'string' && /npm run freshness/.test(step.run));
  const reportIndex = steps.findIndex((/** @type {any} */ step) => typeof step?.run === 'string' && /npm run report/.test(step.run));
  if (freshnessIndex < 0) fail('report job must run npm run freshness');
  else if (!/--live/.test(steps[freshnessIndex].run)) fail('freshness step must pass --live');
  if (reportIndex < 0) fail('report job must run npm run report');
  else {
    if (!/--freshness/.test(steps[reportIndex].run)) fail('report step must pass --freshness <file>');
    if (!/GITHUB_STEP_SUMMARY/.test(steps[reportIndex].run) && !/GITHUB_STEP_SUMMARY/.test(stepRuns(job).join('\n'))) {
      fail('report output must go to GITHUB_STEP_SUMMARY');
    }
  }
  if (freshnessIndex >= 0 && reportIndex >= 0 && reportIndex <= freshnessIndex) fail('freshness must run before report');
  const artifact = steps.find((/** @type {any} */ step) => typeof step?.uses === 'string' && step.uses.startsWith('actions/upload-artifact@'));
  if (!artifact) fail('report job must upload the report artifact');
  else {
    if (artifact.with?.['retention-days'] !== 30) fail('report artifact must set retention-days: 30');
    if (String(artifact.with?.path ?? '').trim() === '') fail('report artifact must set a path');
  }
  if (/\bgit\s+(?:commit|push)\b/.test(entry.text)) fail('report workflow must not commit or push');
  if (/\bgh\s+issue\s+create\b/.test(entry.text)) fail('report workflow must not open issues');
  for (const [label, pattern] of [
    ['freshness', /npm run freshness/],
    ['report', /npm run report/],
  ]) {
    const scriptStep = findRunStep(job, pattern);
    if (!scriptStep) continue;
    for (const [key, expected] of [
      ['DATABASE_URL', '${{ secrets.DATABASE_URL }}'],
      ['ALLOW_REMOTE_DB', '${{ vars.ALLOW_REMOTE_DB }}'],
    ]) {
      if (String(scriptStep.env?.[key] ?? '').trim() !== expected) fail(`report ${label} step env ${key} must be ${expected}`);
    }
  }
}

/**
 * @param {any} job
 * @param {RegExp} pattern
 * @returns {any}
 */
function findRunStep(job, pattern) {
  if (!Array.isArray(job.steps)) return undefined;
  return job.steps.find((/** @type {any} */ step) => typeof step?.run === 'string' && pattern.test(step.run));
}

/**
 * @param {any} job
 * @returns {string[]}
 */
function stepRuns(job) {
  if (!Array.isArray(job.steps)) return [];
  return job.steps.map((/** @type {any} */ step) => (typeof step?.run === 'string' ? step.run : ''));
}

/**
 * @param {string} [root]
 * @returns {CheckResult}
 */
export function checkRepository(root = process.cwd()) {
  const dir = path.join(root, '.github', 'workflows');
  let files;
  try {
    files = readdirSync(dir).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml')).sort();
  } catch (error) {
    return { errors: [`cannot read .github/workflows: ${error instanceof Error ? error.message : String(error)}`], checked: [] };
  }
  const workflows = files.map((name) => ({ name, text: readFileSync(path.join(dir, name), 'utf8') }));
  const readOptional = (/** @type {string} */ file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8');
    } catch {
      return '';
    }
  };
  const context = { workflowNames: readOptional('docs/workflow-names.md') };
  const result = checkWorkflowSet(workflows, context);
  if (!context.workflowNames) result.errors.push('docs/workflow-names.md is missing or unreadable');
  else if (result.errors.length === 0) {
    // An empty table would make the name check vacuous.
    const names = parseWorkflowNames(context.workflowNames);
    if (names.secrets.size + names.variables.size === 0) result.errors.push('docs/workflow-names.md lists no secret or variable names');
  }
  return result;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const result = checkRepository(process.cwd());
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`check:workflows: ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`check:workflows: ${result.checked.length} workflow files pass (${result.checked.join(', ')})`);
  }
}
