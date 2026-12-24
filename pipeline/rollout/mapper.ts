/**
 * A MAPPER is the pure function that turns a posting into an answer TOGETHER WITH the version label of the rules that make it (row D10c fix round, D10c-5).
 * A sweep writes rows under a label, and the label must be the mapper's own: `sweepVersion` refuses a label that is not `mapper.version`, so the rules of today
 * can never be written under an older label (which would make a changed job visible under a version that was validated for other results), and the reserved
 * bootstrap label can never be written at all. D13 will bring a model-assisted mapper with its own label.
 *
 * Pure: it imports the label and the rules mapper and nothing else.
 */
import type { PlaceIndex } from '../fields/places/index.ts';
import { toClassification, type Mapped, type RolloutPosting } from './toClassification.ts';
import { RULES_VERSION } from './version.ts';

export interface Mapper {
  /** The version label of the answers this mapper gives. */
  readonly version: string;
  /** Deterministic: the same posting and place index give an equal answer. */
  readonly map: (posting: RolloutPosting, places: PlaceIndex) => Mapped;
}

/** The rules of this tree: `RULES_VERSION` is the composition of the two package labels, and `toClassification` is what those labels guard. */
export const rulesMapper: Mapper = Object.freeze({ version: RULES_VERSION, map: toClassification });
