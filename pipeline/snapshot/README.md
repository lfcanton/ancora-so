# pipeline/snapshot (row D14a)

The snapshot builder of contract C1: one staged generation from `visible_postings`. **Not here (D14b):** the reader pointer `manifest.json`, its conditional write, the Blob upload, retention.

- `mapping.ts`, `blobs.ts`, `canonical.ts`, `types.ts`: PURE (no clock, randomness, environment, network, `pg`). One `visible_postings` row to a result row and a detail blob (`resolveRow`, `toResultRow`, `toDetailBlob`, `mapRow`); the results blob (rows in the web's order, facets from the web's own `facetsForRows`), receipts, companies, tombstones, known ids, health, the candidate manifest; canonical JSON (sorted keys, no whitespace, one `\n`) and SHA-256.
- `cut.ts`: `readCut` = ONE `REPEATABLE READ, READ ONLY` transaction: `cut_at` (`jb_as_of()`), the policy row, the view in id windows, then places, companies, boards, health, closed postings, departed ids. `readPolicyFence` is the version fence, read AFTER the cut (a repeatable-read re-read cannot see a move).
- `store.ts`, `fsStore.ts`: `SnapshotStore` (`has`, `put`, `list`, `get`), a bounded memory store and a file store (atomic rename).
- `build.ts`: `buildGeneration(deps)` returns a `BuildReport` (counts only). Writes `g{N}/results.json receipts.json companies.json tombstones.json health.json details-index.json` and, LAST, `manifest.candidate.json`; detail blobs `d/{posting}/{sha256}.json` only when the store lacks them.
- `scripts/snapshot.ts` (`npm run snapshot`, runs through `tsx`): `DATABASE_URL`, `SNAPSHOT_DIR` (outside the repository), local-only guard.

Every decision of the row is a function of a named table or rule in `mapping.ts` and is counted in the report (`heldOut`, `dropped`, `mapped`, `unknownCounts`); see `docs/briefs/row-d14a.md` section 4.
