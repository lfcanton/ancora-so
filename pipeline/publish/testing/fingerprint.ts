/**
 * Run in a FRESH process by `pack.test.ts` (AC-PUB-1): packs one fixed synthetic generation and prints the SHA-256 of every file it would upload, as JSON. Test support only.
 */
import { sha256Hex } from '../../snapshot/canonical.ts';
import { planPublication } from '../pack.ts';
import { range, synthGeneration, urlOf, emptyLedger } from './synth.ts';

const cutAt = '2026-12-24T12:00:00.000Z';
const plan = planPublication({ ...synthGeneration({ g: 3, cutAt, members: range(1, 25) }), ledger: emptyLedger(), urlOf, limits: { packMax: 8, rollingMax: 8 } });
process.stdout.write(`${JSON.stringify({ core: sha256Hex(plan.core.gz), packs: plan.newPacks.map((pack) => sha256Hex(pack.gz)), paths: [plan.core.path, ...plan.newPacks.map((pack) => pack.path)] })}\n`);
