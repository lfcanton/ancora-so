import { spawn, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const wrapper = fileURLToPath(
  new URL('../scripts/with-browser-slot.sh', import.meta.url),
);
const LOW_LOAD = "printf '0.10 0.20 0.30\\n'";

interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

interface Running {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  done: Promise<RunResult>;
  exited: () => boolean;
}

let root: string;
let slotA: string;
let slotB: string;

function baseEnv(extra: Record<string, string> = {}) {
  return {
    ...process.env,
    JB_SLOT_DIRS: `${slotA} ${slotB}`,
    JB_SLOT_POLL_S: '0.05',
    JB_LOAD_POLL_S: '0.05',
    JB_LOADAVG_CMD: LOW_LOAD,
    ...extra,
  };
}

function start(
  args: string[],
  extraEnv: Record<string, string> = {},
): Running {
  const child = spawn(wrapper, args, {
    env: baseEnv(extraEnv),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  let didExit = false;
  child.stdout?.on('data', (chunk) => {
    out += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    err += String(chunk);
  });
  const done = new Promise<RunResult>((resolve) => {
    child.on('close', (code, signal) => {
      didExit = true;
      resolve({ code, signal, stdout: out, stderr: err });
    });
  });
  return {
    child,
    stdout: () => out,
    stderr: () => err,
    done,
    exited: () => didExit,
  };
}

function run(
  args: string[],
  extraEnv: Record<string, string> = {},
): Promise<RunResult> {
  return start(args, extraEnv).done;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  condition: () => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await wait(20);
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'jb-browser-slot-test-'));
  slotA = join(root, 'slot-a');
  slotB = join(root, 'slot-b');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('with-browser-slot.sh', () => {
  test('takes a free slot, writes its pid, runs the command and removes the slot after success', async () => {
    const pidFile = join(root, 'pid.txt');
    const result = await run([
      'sh',
      '-c',
      `echo ok; cat "$1/pid" > "$2"`,
      '_',
      slotA,
      pidFile,
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('ok');
    expect(result.stdout).toContain(`slot taken: ${slotA}`);
    expect(result.stdout).toContain(`slot released: ${slotA}`);
    expect(Number(readFileSync(pidFile, 'utf8').trim())).toBeGreaterThan(0);
    expect(existsSync(slotA)).toBe(false);
    expect(existsSync(slotB)).toBe(false);
  });

  test('passes the command exit code through and still removes the slot after failure', async () => {
    const result = await run(['sh', '-c', 'exit 7']);
    expect(result.code).toBe(7);
    expect(existsSync(slotA)).toBe(false);
    expect(existsSync(slotB)).toBe(false);
  });

  test('waits while both slots are held by live pids, proceeds when one is released, and never removes a live holder folder', async () => {
    mkdirSync(slotA);
    mkdirSync(slotB);
    writeFileSync(join(slotA, 'pid'), `${process.pid}\n`);
    writeFileSync(join(slotB, 'pid'), `${process.pid}\n`);
    writeFileSync(join(slotA, 'marker'), 'holder-a');

    const ranFile = join(root, 'ran.txt');
    const running = start([
      'sh',
      '-c',
      'echo ran > "$1"',
      '_',
      ranFile,
    ]);
    await waitFor(() => running.stdout().includes('browser slots busy'));
    expect(running.exited()).toBe(false);
    expect(existsSync(ranFile)).toBe(false);

    // The live holder of slot B finishes and removes its own folder.
    rmSync(slotB, { recursive: true, force: true });
    const result = await running.done;
    expect(result.code).toBe(0);
    expect(existsSync(ranFile)).toBe(true);
    // Slot A belongs to a live process and must be untouched.
    expect(existsSync(slotA)).toBe(true);
    expect(readFileSync(join(slotA, 'marker'), 'utf8')).toBe('holder-a');
    expect(Number(readFileSync(join(slotA, 'pid'), 'utf8').trim())).toBe(
      process.pid,
    );
    // The wrapper's own slot was B and is cleaned up.
    expect(existsSync(slotB)).toBe(false);
  });

  test('takes over a slot whose pid file names a dead process under the guard', async () => {
    mkdirSync(slotA);
    writeFileSync(join(slotA, 'pid'), '999999999\n');
    mkdirSync(slotB);
    writeFileSync(join(slotB, 'pid'), `${process.pid}\n`);

    const pidFile = join(root, 'taken-pid.txt');
    const result = await run([
      'sh',
      '-c',
      `cat "$1/pid" > "$2"; echo took-over`,
      '_',
      slotA,
      pidFile,
    ]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('took-over');
    expect(result.stdout).toContain(`slot taken: ${slotA}`);
    const takenPid = Number(readFileSync(pidFile, 'utf8').trim());
    expect(takenPid).toBeGreaterThan(0);
    expect(takenPid).not.toBe(999999999);
    expect(existsSync(slotA)).toBe(false);
    // The other live holder was never touched.
    expect(existsSync(slotB)).toBe(true);
    expect(Number(readFileSync(join(slotB, 'pid'), 'utf8').trim())).toBe(
      process.pid,
    );
  });

  test('waits while the 5-minute load average is >= 8 and runs once it drops', async () => {
    const loadFile = join(root, 'loadavg.txt');
    writeFileSync(loadFile, '0.10 9.50 0.30\n');
    const ranFile = join(root, 'ran-after-load.txt');
    const running = start(
      ['sh', '-c', 'echo ran > "$1"', '_', ranFile],
      { JB_LOADAVG_CMD: `cat '${loadFile}'` },
    );
    await waitFor(() => running.stdout().includes('load average 9.50 >= 8'));
    expect(running.exited()).toBe(false);
    expect(existsSync(ranFile)).toBe(false);
    expect(existsSync(slotA)).toBe(false);
    expect(existsSync(slotB)).toBe(false);

    writeFileSync(loadFile, '0.10 0.20 0.30\n');
    const result = await running.done;
    expect(result.code).toBe(0);
    expect(existsSync(ranFile)).toBe(true);
    expect(result.stdout).toContain(`slot taken: ${slotA}`);
    expect(result.stdout).toContain(`slot released: ${slotA}`);
    expect(existsSync(slotA)).toBe(false);
  });
});
