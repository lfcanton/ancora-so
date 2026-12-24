// Row D14a, part E: `scripts/snapshot.ts`. One JSON line (the BuildReport) on stdout, a local-only guard like `scripts/ingest.ts`, a directory outside the repository, no pointer.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { checkDirectory, snapshot } from '../../scripts/snapshot.ts';
import { HOUR, LABEL, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';

let rig: SnapshotRig;
const dirs: string[] = [];
beforeAll(async () => {
  rig = await createSnapshotRig();
  await rig.reset();
  await rig.addCompany(1);
  await rig.addBoard(10, 1, { last_healthy_fetch_at: new Date(Date.now() - HOUR).toISOString() }); // the CLI runs on the real clock (no jb.as_of)
  await rig.setActive(LABEL);
  await rig.addPosting({ id: 1, boardId: 10 });
});
afterAll(async () => {
  await rig?.close();
});
afterEach(async () => {
  while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true });
});

const sink = () => {
  const out: string[] = [];
  return { out, write: (text: string) => out.push(text) };
};
const scratch = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jb-snapshot-cli-'));
  dirs.push(dir);
  return dir;
};

describe('npm run snapshot', () => {
  test('builds one generation into the directory and prints the report as ONE JSON line; writes no reader pointer', async () => {
    const dir = await scratch();
    const stdout = sink();
    const stderr = sink();
    const { code, report } = await snapshot({ DATABASE_URL: rig.db.url, SNAPSHOT_DIR: dir }, { stdout, stderr });
    expect(code).toBe(0);
    expect(stderr.out).toEqual([]);
    expect(stdout.out).toHaveLength(1);
    expect(stdout.out[0]?.endsWith('\n')).toBe(true);
    expect(JSON.parse(stdout.out[0] as string)).toMatchObject({ g: report?.g, postings: 1, viewRows: 1, activeLabel: LABEL });
    expect(await readdir(dir)).toEqual(['d', `g${report?.g}`]);
    expect((await readdir(join(dir, `g${report?.g}`))).sort()).toContain('manifest.candidate.json');
    expect(await readdir(dir)).not.toContain('manifest.json');
  });

  test('a database that is not on this machine is refused unless ALLOW_REMOTE_DB=1; the message never carries the URL', async () => {
    const stderr = sink();
    const { code } = await snapshot({ DATABASE_URL: 'postgres://user:secret@db.example.com:5432/x', SNAPSHOT_DIR: await scratch() }, { stdout: sink(), stderr });
    expect(code).toBe(1);
    expect(stderr.out.join('')).toMatch(/not on this machine/);
    expect(stderr.out.join('')).not.toMatch(/secret|db\.example\.com:5432/);
  });

  test('the directory must be given and must be outside the repository; a bad batch size is refused; nothing is written then', async () => {
    expect(() => checkDirectory('')).toThrow(/required/);
    expect(() => checkDirectory(join(process.cwd(), 'snapshots'))).toThrow(/outside the repository/);
    expect(() => checkDirectory(process.cwd())).toThrow(/outside the repository/);
    expect(checkDirectory(join(tmpdir(), 'x'))).toBe(join(tmpdir(), 'x'));
    for (const env of [{ SNAPSHOT_DIR: '' }, { SNAPSHOT_DIR: join(process.cwd(), 'out') }, { SNAPSHOT_DIR: await scratch(), SNAPSHOT_BATCH_SIZE: '0' }, { SNAPSHOT_DIR: await scratch(), SNAPSHOT_BATCH_SIZE: 'many' }]) {
      const stderr = sink();
      const { code } = await snapshot({ DATABASE_URL: rig.db.url, ...env }, { stdout: sink(), stderr });
      expect(code, JSON.stringify(env)).toBe(1);
      expect(stderr.out).toHaveLength(1);
    }
    expect((await snapshot({}, { stdout: sink(), stderr: sink() })).code).toBe(1);
  });

  test('a failed build is exit code 1 with the error code on stderr and no pointer', async () => {
    await rig.session.query(`UPDATE active_policy_version SET version = '0'`);
    const dir = await scratch();
    const stderr = sink();
    const { code } = await snapshot({ DATABASE_URL: rig.db.url, SNAPSHOT_DIR: dir }, { stdout: sink(), stderr });
    await rig.setActive(LABEL);
    expect(code).toBe(1);
    expect(stderr.out.join('')).toMatch(/no_active_policy/);
    expect(await readdir(dir)).toEqual([]);
  });
});
