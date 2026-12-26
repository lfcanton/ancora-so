/**
 * Row W10b cold-load timing (AC-RD-11).
 *
 * Builds one publication through the REAL packer from a 5,000-member synthetic
 * generation (`pipeline/publish/testing/synth.ts`, read-only test support),
 * serves it through the in-memory ports and measures, on a fresh reader each
 * run, the reader's cold core load (pointer parse + fetch + gunzip + SHA-256 +
 * zod parse), one cold detail pack, and the zod parse cost alone.
 *
 * The real-corpus core is tiny (25 members); the 5,000-member generation here
 * is synthetic. AC-R1's LCP budget is 1,500 ms on `/`: a cold instance pays
 * this load once per generation. The test asserts only the generous bound the
 * brief names (median core cold load under 800 ms) and prints the real
 * figures; `SNAPSHOT_MEASUREMENTS_WEB` writes them to a JSON file when set.
 *
 * No browser, no network.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, test } from 'vitest';
import { createCoreBlobSchema, createPackBlobSchema } from '../schema';
import { SnapshotReader } from './reader';
import { InMemoryBlobPort, InMemoryPointerPort } from './testing/fakes';
import {
  emptyLedger,
  range,
  synthGeneration,
  urlOf,
} from '../../../pipeline/publish/testing/synth.ts';
import { planPublication } from '../../../pipeline/publish/pack.ts';

const MEMBERS = 5000;
const RUNS = 7;
const CUT_AT = '2026-12-26T12:00:00.000Z';
const ORIGIN = 'https://blob.example.com';
const CORE_COLD_BOUND_MS = 800;
const DECODER = new TextDecoder('utf-8', { fatal: true });

interface Stats {
  median: number;
  min: number;
  max: number;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function stats(values: readonly number[]): Stats {
  if (values.length === 0) throw new Error('no measurements');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    median: round(sorted[middle] as number),
    min: round(sorted[0] as number),
    max: round(sorted[sorted.length - 1] as number),
  };
}

describe('AC-RD-11: cold-load timing of a 5,000-member publication (synthetic)', () => {
  test(
    'cold reader core + one pack + zod parse are measured and reported',
    async () => {
      const started = performance.now();
      const generation = synthGeneration({
        g: 1,
        cutAt: CUT_AT,
        members: range(1, MEMBERS),
      });
      const plan = planPublication({
        ...generation,
        ledger: emptyLedger(),
        urlOf,
      });
      expect(plan.newPacks.length).toBe(13);
      expect(plan.core.value.results.rows).toHaveLength(MEMBERS);
      expect(plan.core.value.details.packs).toHaveLength(13);

      const pointerJson = JSON.stringify(plan.pointer);
      const blobs = new InMemoryBlobPort();
      blobs.put(plan.core.url, plan.core.gz);
      for (const pack of plan.newPacks) blobs.put(pack.url, pack.gz);
      const firstPackRef = plan.core.value.details.packs[0]!;
      const firstPack = plan.newPacks.find(
        (pack) => pack.path === firstPackRef.path,
      );
      if (firstPack === undefined) throw new Error('first referenced pack missing');
      const packMemberEntry = Object.entries(
        plan.core.value.details.index,
      ).find(([, position]) => position === 0);
      if (packMemberEntry === undefined) throw new Error('no member in pack 0');
      const packMemberId = packMemberEntry[0];

      const coreJson: unknown = JSON.parse(DECODER.decode(plan.core.raw));
      const packJson: unknown = JSON.parse(DECODER.decode(firstPack.raw));

      const coreMs: number[] = [];
      const packMs: number[] = [];
      const zodCoreMs: number[] = [];
      const zodPackMs: number[] = [];

      for (let run = 0; run < RUNS; run += 1) {
        const reader = new SnapshotReader({
          pointer: new InMemoryPointerPort(pointerJson),
          blobs,
          now: () => new Date(CUT_AT),
          allowedOrigin: ORIGIN,
        });
        const coreStart = performance.now();
        const opened = await reader.open();
        const coreEnd = performance.now();
        expect(opened.ok).toBe(true);
        if (!opened.ok) throw new Error(`cold open failed: ${opened.error.kind}`);
        coreMs.push(coreEnd - coreStart);
        expect(opened.snapshot.source.results.rows).toHaveLength(MEMBERS);

        const packStart = performance.now();
        const ready = await opened.snapshot.ensureDetails([packMemberId]);
        const packEnd = performance.now();
        expect(ready).toBe(true);
        packMs.push(packEnd - packStart);

        // Zod parse alone: the JSON value is already parsed; only the schema
        // parse is timed (the same schema the reader builds per load).
        const zodCoreStart = performance.now();
        const parsedCore = createCoreBlobSchema().safeParse(coreJson);
        const zodCoreEnd = performance.now();
        expect(parsedCore.success).toBe(true);
        zodCoreMs.push(zodCoreEnd - zodCoreStart);

        const zodPackStart = performance.now();
        const parsedPack = createPackBlobSchema().safeParse(packJson);
        const zodPackEnd = performance.now();
        expect(parsedPack.success).toBe(true);
        zodPackMs.push(zodPackEnd - zodPackStart);
      }

      const coreStats = stats(coreMs);
      const packStats = stats(packMs);
      const zodCoreStats = stats(zodCoreMs);
      const zodPackStats = stats(zodPackMs);
      const buildMs = round(performance.now() - started);

      const measurements = {
        note: 'Synthetic 5,000-member generation built through pipeline/publish/testing/synth.ts and the real packer; the real-corpus core is tiny (25 members), this is not the real corpus. Timings are medians of 7 cold-reader runs on this Mac with the in-memory fake ports.',
        measuredAt: new Date().toISOString(),
        node: process.version,
        platform: process.platform,
        loadAvg1m: round(loadavg()[0] ?? 0, 2),
        synthetic: {
          members: MEMBERS,
          packs: plan.newPacks.length,
          coreBytesRaw: plan.core.bytesRaw,
          coreBytesGz: plan.core.bytesGz,
          packMembers: firstPack.ids.length,
          packBytesRaw: firstPack.bytesRaw,
          packBytesGz: firstPack.bytesGz,
        },
        runs: RUNS,
        ms: {
          coreColdLoad: coreStats,
          packColdLoad: packStats,
          zodCoreParseOnly: zodCoreStats,
          zodPackParseOnly: zodPackStats,
        },
        boundsMs: { coreColdLoadMedianMax: CORE_COLD_BOUND_MS },
        buildMs,
      };

      const output = process.env.SNAPSHOT_MEASUREMENTS_WEB;
      if (typeof output === 'string' && output.trim() !== '') {
        const target = resolve(process.cwd(), output);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, `${JSON.stringify(measurements, null, 2)}\n`);
        console.log(`[snapshot cold-load] wrote ${target}`);
      }

      console.log(
        `[snapshot cold-load] synthetic ${MEMBERS} members (${plan.newPacks.length} packs): ` +
          `core cold load median ${coreStats.median} ms (min ${coreStats.min}, max ${coreStats.max}); ` +
          `one pack median ${packStats.median} ms (min ${packStats.min}, max ${packStats.max}); ` +
          `zod core parse alone median ${zodCoreStats.median} ms (min ${zodCoreStats.min}, max ${zodCoreStats.max}); ` +
          `zod pack parse alone median ${zodPackStats.median} ms (min ${zodPackStats.min}, max ${zodPackStats.max}); ` +
          `core raw ${plan.core.bytesRaw} B, gz ${plan.core.bytesGz} B; ` +
          `pack raw ${firstPack.bytesRaw} B, gz ${firstPack.bytesGz} B. ` +
          'Real-corpus core is tiny (25 members); this 5,000-member corpus is synthetic.',
      );

      // Only generous bounds (AC-RD-11): core cold load under 800 ms, and a
      // pack (at most 400 details) comfortably inside the same bound.
      expect(coreStats.median).toBeLessThan(CORE_COLD_BOUND_MS);
      expect(packStats.median).toBeLessThan(CORE_COLD_BOUND_MS);
    },
    120_000,
  );
});
