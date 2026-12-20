// @ts-nocheck — intentionally broken paths to exercise the lint boundary.
import { FIXTURE_SOURCE } from '../data/fixture';
import { SAMPLE_DATA } from '../data/fixtures/sample';
import type { SnapshotSource } from '../data/source';

export const leakedSource: SnapshotSource = FIXTURE_SOURCE;
export const leakedSample = SAMPLE_DATA;

export async function leakDynamic() {
  return import('../data/fixture');
}
