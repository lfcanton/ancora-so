/**
 * The two sidecar files of a generation that the C1 manifest schema has no slot for (row D14a fix round, D14a-2 and D14a-4). Both are STRICT checked schemas (zod); a file that
 * does not parse is unreadable, never half-trusted. Pure: no I/O.
 *
 * `g{N}/details-index.json` is the compact, verified index of the generation: one entry per published member `[id, detail sha256, company id, role]` (ids ascending as numbers),
 * and `departed`, one entry `[id, company id, role]` per id of the known-id index. The NEXT build reads it (never the previous `results.json`, which is the whole result set) to know
 * which ids were published, which ones left, and the company and role a tombstone's similar roles need once the posting is closed and the active label no longer classifies it.
 *
 * `g{N}/policy.json` carries the policy identity of the cut (label, activation instant at microsecond text precision, audit tail, a digest of the field policy) and the SHA-256 of the
 * details index. D14b compares this identity under the policy-row lock when it advances the pointer (C6).
 */
import { z } from 'zod';
import { canonicalJson, sha256Hex } from './canonical.ts';
import { compareIds, generationPath } from './blobs.ts';

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().regex(/^[0-9]+$/);

export const DETAILS_INDEX_VERSION = 1;
export const POLICY_FILE_VERSION = 1;

export const detailsIndexSchema = z
  .strictObject({
    version: z.literal(DETAILS_INDEX_VERSION),
    g: z.number().int().positive(),
    cut_at: z.iso.datetime({ offset: true }),
    members: z.array(z.tuple([id, sha, id, z.string().min(1)])),
    departed: z.array(z.tuple([id, id, z.string().min(1)])),
  })
  .superRefine((index, ctx) => {
    for (const [name, list] of [['members', index.members], ['departed', index.departed]] as const) {
      const seen = new Set<string>();
      list.forEach((entry, position) => {
        if (seen.has(entry[0])) ctx.addIssue({ code: 'custom', path: [name, position, 0], message: `duplicate id ${entry[0]}` });
        seen.add(entry[0]);
      });
    }
  });
export type DetailsIndex = z.infer<typeof detailsIndexSchema>;

export const policyFileSchema = z.strictObject({
  version: z.literal(POLICY_FILE_VERSION),
  g: z.number().int().positive(),
  cut_at: z.iso.datetime({ offset: true }),
  active_label: z.string().min(1),
  /** `active_policy_version.activated_at::text` at the cut (microseconds). */
  activated_at: z.string().min(1),
  /** The newest `policy_activations.activated_at::text` at the cut, or null. */
  last_activation_at: z.string().min(1).nullable(),
  /** SHA-256 of the canonical JSON of `active_policy_version.field_policy` at the cut. */
  field_policy_digest: sha,
  details_index: z.strictObject({ path: z.string().min(1), sha256: sha }),
});
export type PolicyFile = z.infer<typeof policyFileSchema>;

export const fieldPolicyDigest = (fieldPolicy: Readonly<Record<string, unknown>>): string => sha256Hex(canonicalJson(fieldPolicy));

export interface IndexInput {
  readonly g: number;
  readonly cutAt: string;
  /** Published members: id, detail hash, company id, role. */
  readonly members: readonly (readonly [string, string, string, string])[];
  readonly departed: readonly (readonly [string, string, string])[];
}

export function buildDetailsIndex(input: IndexInput): DetailsIndex {
  return detailsIndexSchema.parse({
    version: DETAILS_INDEX_VERSION,
    g: input.g,
    cut_at: input.cutAt,
    members: [...input.members].sort((a, b) => compareIds(a[0], b[0])),
    departed: [...input.departed].sort((a, b) => compareIds(a[0], b[0])),
  });
}

export interface PolicyInput {
  readonly g: number;
  readonly cutAt: string;
  readonly label: string;
  readonly activatedAt: string;
  readonly lastActivationAt: string | null;
  readonly fieldPolicy: Readonly<Record<string, unknown>>;
  readonly detailsIndexSha256: string;
}

export function buildPolicyFile(input: PolicyInput): PolicyFile {
  return policyFileSchema.parse({
    version: POLICY_FILE_VERSION,
    g: input.g,
    cut_at: input.cutAt,
    active_label: input.label,
    activated_at: input.activatedAt,
    last_activation_at: input.lastActivationAt,
    field_policy_digest: fieldPolicyDigest(input.fieldPolicy),
    details_index: { path: generationPath(input.g, 'details-index.json'), sha256: input.detailsIndexSha256 },
  });
}
