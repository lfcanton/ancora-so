# D14b design spike: a snapshot publication layout inside the Blob Hobby limits

> **S2b corrections (Lead, 2026-12-25; `docs/research.md` §6.4; these override the text below).** (1) `del` does NOT count as an advanced operation (it counts only toward the rate limit, once per URL): the sweep costs 0 advanced operations and the monthly total is about 431 (worst case no longer 834); keep the governor constants, they now carry more margin. (2) `put` also needs `access: 'public'`. (3) The docs give no error name or message for a refused `put` on an existing path: the live adapter confirms with `head()` (a simple operation), never by parsing a message. (4) `EVAL` is billed as 1 command plus 1 per inner call: the CAS script costs 3, so the publisher uses about 72 Redis commands a day (not 48) and the web budget is N of about 3,264 views and clicks a day. (5) There is no Hobby billing cycle: the rolling 31-day window is right. (6) Unverified still: whether `EVAL` works on Upstash Free and whether an ACL token exists there: D14b-5 must prove `EVAL` on the real Free database before relying on it, with a fallback of a WATCH-free compare in the publisher's single writer (one publisher at a time under the Postgres fence) and a plain `SET` for the pointer.

Row **D14b-design** (Designer, architecture spike, docs only), 2026-12-25. Input: `docs/briefs/row-d14b-design.md`. This file proposes; the Lead decides. **Nothing here needs a new account or money.** The two things that would (plan B on Cloudflare R2, a paid Blob tier) are named in §8 and not recommended.

**Rule for figures.** Every vendor figure below comes from `docs/research.md` §6 (read 2026-12-25) and is cited by its row (1a to 6e). Every other number is either **measured** (cited to the repo) or an **assumption**, marked *(assumption)*. Anything about vendor behaviour that research §6 does not state is marked **unverified**. §9 lists what a research row must read.

---

## 0. Recommendation in three sentences

Publish **one immutable, gzip-compressed "core" file per generation** (results, receipts, companies, tombstones, health, the known-id index, a detail index and the details changed since the last seal), plus **one sealed detail pack about once a day**, all content-addressed and never overwritten. The reader pointer moves out of Blob to **the Redis key `snapshot:current`, advanced by a compare-and-set script** (C1 already allows this fallback), the Postgres fence stays as it is, and a ledger in Postgres records every blob, so the pipeline **never lists or heads Blob to find out what exists**. A budget governor counts every Blob call the pipeline makes over a rolling 31-day window: it alerts at 1,200, halves the publish cadence and pauses the sweep at 1,450, and skips a publish with an alert at 1,600. That is well before the 2,000 at which Blob stops for 30 days.

**Monthly Blob writes (advanced operations), steady state: about 403 uploads, plus at most about 403 deletes if deletes count (unverified), plus about 5 lists and 10 for recovery: about 834 in the worst case (about 431 if deletes are free)**, against 2,000. That is 42 % of the allowance, under a pipeline cap of 1,600 that keeps 400 in reserve for dashboard browsing and unknowns. The current layout needs about 9,700 (§2).

---

## 1. Inputs

| Input | Value | Where from |
|---|---|---|
| Blob advanced ops (upload, copy, list, store create; dashboard browsing counts) | 2,000 a month | research 1c |
| Blob simple ops (metadata, cache-miss reads by URL) | 10,000 a month (322 a day) | research 1b |
| Blob transfer / storage | 10 GB a month (330 MB a day) / 1 GB (GB-month average) | research 1d, 1a |
| Blob at the limit | Blob is lost for 30 days, no charge | research 1f |
| Blob rate | 1,500 advanced a minute | research 1e |
| Upstash Free | 500,000 commands a month, 10 GB bandwidth, 10 MB request, 1 database, hard stop | research 3a, 3b, 3d |
| Neon egress | 5 GB a month, about 13 MB per publish, pipeline reads included | research 4c, 6.3 |
| Vercel functions | 1,000,000 invocations a month, 4 CPU-hours, one fixed 2 GB / 1 vCPU size | research 2b, 2c, 2d |
| Publishes | 12 a day, 372 a month | research 6.3 *(assumption there)* |
| New postings | about 150 a day | research 6.0 |
| Changed details of existing postings | about 50 a day | *(assumption)* |
| Visible members | 5,000 | *(assumption: architecture §7 "first backfill of ~5,000 postings"; W1b benchmarked 3,000)* |
| Results bytes per row | 586 B raw (55.9 MiB at 100,000 rows) | **measured**, backlog 236 b; C1 W1b says 1.7 MB at 3,000 |
| Detail blob | about 2 KB | *(assumption, architecture §7)* |
| Boards | 1,000 | research 6.3 (gate B) |
| JSON gzip ratio | 5:1 | *(assumption; D14b-1 measures it on the real corpus)* |
| Receipts as built | boards only (`members: {}`), so about 100 B per board | **measured**, `pipeline/snapshot/blobs.ts:158` |
| Companies blob as built | no time fields, so it changes only when a company, a board or a tier changes | `lib/data/schema.ts` `companyEntrySchema` |

Derived sizes at 5,000 members *(assumption; each figure is the row above times the count)*: results 2.93 MB raw; receipts 0.1 MB; companies 0.3 MB (1,000 × 300 B); tombstones 0.32 MB (7 days × 150 closures × 300 B); known ids 0.14 MB; all details 10 MB.

---

## 2. Why the current layout does not fit (four separate breaches, not one)

The layout is C1 plus D14a as built: per generation `results`, `receipts`, `companies`, `tombstones`, `health`, `details-index`, `policy`, `manifest.candidate`, then the pointer `manifest.json`, plus `d/{posting}/{sha}.json` for each new or changed detail.

1. **Writes.** 9 files plus about 17 details per publish (200 a day ÷ 12) gives 26 per publish, **about 9,700 a month**, which is 4.8 times the allowance. Research's figure of 6,100 counted 5 files per publish.
2. **Simple ops from the writer itself.** `buildGeneration` calls `store.has(path)` once per member (`build.ts`, the detail loop) and `readPrevious` calls `store.list('g')` and `get`. Against Blob, `has` is a `head()`, which is a simple op (1b): 5,000 × 12 = **60,000 a day, 186 times the daily simple budget**, and every `list` is an advanced op. The D14a store must never be Blob.
3. **Simple ops from readers.** A mutable `manifest.json` has to be read on every request, or with a short cache, so every read is a cache miss. One detail blob per posting means one miss per distinct job page: a single crawl of 5,000 job pages is 5,000 misses, half the month's allowance in a day.
4. **Bytes.** About 4.3 MB raw per publish, 52 MB a day, 1.6 GB a month uploaded. A cold function instance needs the 2.93 MB results blob for every page, so the 330 MB a day transfer allows only about 110 cold loads.

**Consequence for every option:** (a) the pointer must not live in Blob; (b) the pipeline must learn what exists from its own ledger, never from `head` or `list`; (c) details must be grouped so that a crawl touches tens of files, not thousands; (d) the count of files per publish must be about 1.

---

## 3. Options

Common to every option: browsers never fetch Blob. Only server functions do, and they keep immutable files in instance memory, keyed by hash. A "visitor download" below therefore means what the function must load on a cold instance for that page.

### Comparison (5,000 members, 12 publishes a day, 31 days)

| | Writes per publish | Writes per month (uploads + deletes, worst case) | Cache-miss reads per day (322 allowed) | Bytes uploaded per publish / per month | Cold load (a) roles list, (b) job page, (c) company page | Verdict |
|---|---|---|---|---|---|---|
| **0. Current (C1 + D14a)** | 26 | 9,700 + deletes | > 60,000 (writer `head`) plus pointer plus details | 4.3 MB / 1.6 GB | (a) 2.93 MB raw; (b) 2.93 MB + 2 KB; (c) 2.93 + 0.3 MB | Fails 4 ways |
| **1a. Hash-bucket detail packs (B = 32) + separate generation files + Blob pointer** | 6 files + 13.3 buckets ≈ 19 | ≈ 7,100 + deletes | ≈ 400 + pointer reads | ≈ 4.6 MB / 1.7 GB | same as 0, plus a bucket of ≈ 310 KB raw for (b) | Fails: changes spread over buckets. Expected touched buckets = 32 × (1 − (31/32)^17) = 13.3; even B = 8 touches 7.2 |
| **1b. One core per generation + daily sealed packs + Redis pointer (RECOMMENDED)** | 1 (plus about 1 a day for the seal) | 403 uploads + ≤ 403 deletes + ≈ 5 lists + ≤ 10 recovery ≈ 834 (13 more once, at the first publish) | ≈ 26 to 90 | ≈ 0.85 MB gz / ≈ 320 MB | (a) core ≈ 0.85 MB gz (4.25 MB raw); (b) core + 1 pack ≤ 160 KB gz; (c) core | Fits with about 55 % headroom |
| **1c. Like 1b, but files overwritten in place on a ring of fixed paths (no deletes)** | 1 | ≈ 403 | unknown | as 1b | as 1b | Depends on unverified overwrite and CDN cache behaviour (§3.3). Kept as a later optimisation only |
| **2a. GitHub Pages from the pipeline's public repo (deploy from an Actions artifact) + Redis pointer** | 0 Blob; 1 Pages deploy | 0 Blob | 0 Blob | ≈ 20 MB per deploy (the whole retained set) / ≈ 7 GB | as 1b | Possible plan B. Every Pages figure and term is unverified |
| **2b. GitHub release assets** | 0 Blob; 1 API upload + 1 delete | 0 Blob (about 744 API calls, within 1,000 an hour, 5d) | 0 Blob | as 1b | as 1b | Unverified: download limits, terms for use as a data host |
| **2c. Cloudflare R2 free tier** | 0 Blob | 0 Blob | 0 Blob | as 1b | as 1b | Needs a new account and, unverified, a card on file: a billable path → founder decision; not recommended |
| **3. Redis hot path: pointer + receipts every 2 h, Blob content every 6 h** | 0 to 1 | 124 + 31 + deletes ≈ 310 | ≈ 15 | 0.75 MB × 4 a day | as 1b, plus receipts 100 KB from Redis | Fits best on writes, but needs a new "renew only unchanged boards" rule (principle 1 risk) and shows new roles up to 6 h late |

### 3.1 Option 1a: hash-bucket packs

Detail packs by `hash(id) mod B`, immutable and content-addressed, with only changed buckets rewritten. **It fails on arithmetic:** about 17 changed details per publish land in random buckets, so most buckets change on every publish. Complexity is medium. It is listed to close it.

### 3.2 Option 1b (recommended): see §4 for the full design

How closed and expired postings are handled: a **closed** posting leaves the results and the detail index and enters the tombstones, all inside the core (HTTP 410 from the core alone). Its old bytes stay in an immutable pack, unreferenced for that id. An **expired** posting (receipt older than 8 h) stays in the core and is excluded at request time against the receipts in the same core. Nothing changes from C1's request-time rule. An id that left the view without closing is in the core's known-id index (7 days).

**Quota exhausted:** see §4.8. **Near the limit:** the governor (§4.5) acts before the limit. **Complexity:** medium (a pure packer, a ledger, a publisher with fakes; D14a's builder unchanged). **C1:** the publication and layout sections change (§7). **D14a:** no code change in `build.ts`; only the store it is given changes (§4.2). **W10:** reads one pointer from Redis, one core and the occasional pack; lazy details. **D21:** reads Redis keys, with no Postgres access (§4.9). **Accounts and money:** none (Blob, Upstash and Neon are already in L1).

### 3.3 Option 1c: overwrite on a ring of slots

Writing the core to `s/ring/{g mod R}` with `allowOverwrite` would need no deletes. But a reader that reads a slot right after it is overwritten can receive the old bytes from the CDN (**unverified**: Blob's cache behaviour on overwrite and whether `cacheControlMaxAge` is honoured). The hash check would then fail closed, and roles would disappear for the length of the cache. **Not recommended** until S2b (§9) reads that behaviour. If deletes turn out to be counted and the budget gets tight, it is the first optimisation to revisit.

### 3.4 Option 2: a different static host

- **2a GitHub Pages** (deploy from an Actions artifact, so nothing is committed to git history). Each deploy replaces the whole site, so every deploy must carry all retained generations (≈ 15 cores + packs ≈ 20 MB) to keep C1's 24 h grace. No Blob ops at all. **Unverified, to read:** the Pages limits page (site size, the "soft" bandwidth and builds-per-hour limits, deploy timeout), the Pages section of GitHub's terms and Acceptable Use Policies (is a JSON data host for a site served elsewhere allowed?), the cache headers Pages sends, deploy latency. No new account; money €0. **Failure modes:** a failed deploy keeps the old site (honest: it ages into "Data delayed"); GitHub can disable Pages under its terms. **Changes:** C1 as for 1b (the pointer carries an absolute URL), the publisher gets a second `BlobPort` implementation, W10 is unchanged if the pointer carries absolute URLs, D21 is unchanged.
- **2b Release assets.** Upload the core as an asset of a rolling release. **Unverified:** asset download limits for anonymous clients, redirect and caching behaviour, terms for this use. API calls fit within 1,000 an hour (5d).
- **2c Cloudflare R2.** Free tier figures are **unverified** (not in research §6). It needs a Cloudflare account, and probably a card to enable R2 (**unverified**), so it adds a billable path that principle 7 wants off. A founder decision; not recommended.

**Design consequence I do recommend from option 2:** the pointer carries the **absolute URL** of the core, and W10 accepts any URL under a configured allow-list of origins. Moving the snapshot to Pages after a Blob lockout is then a pipeline change, with no web deploy.

### 3.5 Option 3: Redis as the hot path

Receipts, health and the pointer go to Redis every 2 h; Blob gets a content publish every 6 h. Writes are about 310 a month. **The catch:** a receipt certifies the board's *current membership*. Renewing a board's receipt while the published results still list a posting that board has since dropped would show a closed role as "checked 10 min ago", which is false. So a receipts-only renewal may renew a board only if a digest of its members (ids, row bytes, detail hashes, `card_id`s) equals the digest in the content generation. Every other board keeps its old receipt and ages honestly. That is correct, but it is a new rule, a new place where principle 1 can break, and new roles appear up to 6 h late. **Not recommended now.** If the budget ever gets tight, the governor's simpler fallback is a 4 h content cadence with no renewal in between (§4.5).

---

## 4. The recommended design (option 1b + Redis pointer)

### 4.1 Where everything lives

**Vercel Blob (public store, immutable files only, never overwritten):**

| Path | Content | Written |
|---|---|---|
| `s/v1/core/{sha256}.json.gz` | `CoreBlob` (§4.3), canonical JSON, gzip | once per generation |
| `s/v1/pack/{sha256}.json.gz` | `PackBlob`: up to `PACK_MAX` = 400 details | at a seal (about once a day; 13 at the first publish) |

`{sha256}` is the SHA-256 of the **canonical uncompressed** bytes (`canonical.ts`), so the name does not depend on the zlib version. The reader decompresses and checks that hash. Every upload uses `addRandomSuffix: false`, `allowOverwrite: false`, `contentType: application/gzip`, `cacheControlMaxAge` of one year and no multipart (option names: **unverified** against the SDK, §9). A file whose gzip size exceeds `CORE_MAX_GZ` = 4 MB is refused before upload (`core_too_large`, alert): above that size the layout must shard (the 100,000-posting case of backlog 236 b is a later row).

**Upstash Redis (the existing Free database):**

| Key | Type | Written by | Read by |
|---|---|---|---|
| `snapshot:current` | hash `{g, cut_us, json}`; `json` is the `Pointer` (§4.3) | the CAS script only | W10 (every request, 30 s memo), D21 |
| `snapshot:intent` | string, `{g, cut_at, core_sha256, at}` | publisher, just before the CAS | D21 (mismatch check) |
| `snapshot:attempt` | string, `{at, g, outcome, window_ops, hard_cap}` | publisher, every run | D21, weekly report |
| `snapshot:health` | string, the `HealthRecord` plus `cut_at` (a few KB) | publisher | D21 |
| `blobget:{day}` | counter | W10, one `INCR` per Blob fetch | D16 drain → weekly report |

CAS script, one `EVAL`, one command (whether Upstash Free supports `EVAL`: **unverified**, §9):

```lua
-- KEYS[1] = snapshot:current; ARGV = pointer json, cut_us, g
local cur = redis.call('HMGET', KEYS[1], 'cut_us', 'g')
if cur[1] then
  local c, g = tonumber(cur[1]), tonumber(cur[2])
  local nc, ng = tonumber(ARGV[2]), tonumber(ARGV[3])
  if c > nc or (c == nc and g >= ng) then return 0 end
end
redis.call('HSET', KEYS[1], 'cut_us', ARGV[2], 'g', ARGV[3], 'json', ARGV[1])
return 1
```

`cut_us` (microseconds since the epoch, about 1.8e15) is exact in a Lua double (below 2^53).

**Postgres (Neon; one migration in D14b-2):**

| Table | Holds |
|---|---|
| `snapshot_generations` | `g` PK, `cut_at`, `core_path`, `core_sha256`, `core_bytes_gz`, `core_bytes_raw`, `pointer jsonb`, `state` (`staged`, `fenced`, `served`, `abandoned`), `fenced_at`, `served_at`, `superseded_at` |
| `snapshot_blobs` | `path` PK, `kind` (`core`, `pack`), `sha256`, `bytes`, `state` (`staged`, `uploaded`, `deleted`, `orphan`), `created_g`, `staged_at`, `uploaded_at`, `deleted_at` |
| `snapshot_blob_refs` | (`g`, `path`): which generation references which blob (1 core + about 70 packs, about 1,000 rows over 15 generations) |
| `snapshot_details` | `posting_id` PK, `sha256`, `location` (`rolling` or a pack path), `since_g`: where each published detail currently lives |
| `snapshot_sidecars` | `path` PK, `bytes bytea`, `sha256`, `g`, `created_at`: D14a's sidecars, last 5 generations |
| `blob_ops` | one row per Blob call the pipeline makes: `at`, `op` (`put`, `del`, `list`, `head`, `get`), `n` (URLs in the call), `path`, `outcome`, `g` |

The existing `snapshot_pointer` row (migration 0000, monotonic trigger) stays the fence.

### 4.2 What D14a's builder keeps

`buildGeneration` is not changed. D14b gives it a **`CompositeStore`**: the sidecars (`g*/details-index.json`, `g*/policy.json`, `g*/manifest.candidate.json`) go to `snapshot_sidecars`, so `readPrevious` works across ephemeral Actions runners. Everything else (`g*/results.json` …, `d/…`) goes to a local `fsStore` in the runner's temp directory. Every run therefore writes all detail bytes locally (5,000 × 2 KB = 10 MB of local disk), which is exactly what the packer needs. The builder's `writes` and `bytesWritten` become local counts. The Blob counts are the publisher's (`blob_ops`). Backlog 236 d (details index outside the manifest) is closed by this design: the index lives in `snapshot_details` and in the core's `details.index`.

### 4.3 Schemas (in `lib/data/schema.ts`, shared by the pipeline and W10)

- **`Pointer`** (replaces `Manifest` as the reader pointer): `{ v: 1, generation, cut_at, taxonomy_revision, core: { url, path, sha256, bytes_gz } }`. A few hundred bytes. `url` is absolute (§3.4).
- **`CoreBlob`**: `{ v: 1, generation, cut_at, taxonomy_revision, results: ResultsBlob, receipts: Receipts, companies: CompanyBlob, tombstones: TombstoneBlob, health: HealthRecord, known_ids: KnownIdIndex, details: { packs: [{ path, url, sha256, bytes_gz }], index: Record<id, number>, rolling: Record<id, DetailBlob> } }`. `index[id]` is a position in `packs`, or `-1` for `rolling`. Every result member has exactly one entry; `rolling` holds exactly the `-1` ids. The existing schemas are reused unchanged inside it.
- **`PackBlob`**: `{ v: 1, details: Record<id, DetailBlob> }`. The pack hash covers every detail, so no per-detail hash is shipped to the web.

### 4.4 Where a detail goes (pure packer rules, deterministic)

Inputs: the members of generation `g` with their detail bytes and hashes (local), `snapshot_details`, the live count of each sealed pack, the cut's UTC day, the day of the last seal.

1. **Keep:** a member whose `(id, sha256)` equals its row in `snapshot_details` with a pack location keeps that pack.
2. **Rolling:** every other member (new, changed, or already rolling) goes to `rolling`.
3. **Drop:** an id that left the results leaves the index. Its bytes stay in their pack, unreferenced.
4. **Re-home** (cheap compaction): a sealed pack whose live share is under 25 % has its live members moved into `rolling`, oldest pack first, while `rolling` stays at or under `ROLLING_MAX` = 400. The pack then becomes unreferenced and is swept. This costs no extra write.
5. **Seal:** when `rolling` is non-empty and the cut's UTC day differs from the last seal's day, or when `rolling` exceeds `ROLLING_MAX`, split `rolling` by id order into packs of at most `PACK_MAX` = 400. They are uploaded, `rolling` becomes empty, and their ids point to them.
6. **Same inputs, same bytes:** sorted keys, canonical JSON, a fixed gzip level. An identical pack hash is an identical path, so a retried seal after a crash re-uploads nothing (`snapshot_blobs` already says `uploaded`).

Effect: a day's 150 new and 50 changed details ride in the core (≤ 400 × 2 KB = 0.8 MB raw, ≈ 0.16 MB gz) until the next UTC day's first publish seals them into one pack. The live set settles at about 60 sealed packs *(assumption: 30 to 60-day posting lifetime)*.

### 4.5 Budget governor (before any Blob call)

- **Window** = Σ `n` over `blob_ops` with `op` in {`put`, `list`, `copy`, `del`} and `at > now − 31 days`. `del` is counted until S2b shows it is free. Every attempt is counted, failed ones included. A **rolling 31-day window** is at or below the cap in every billing period of up to 31 days, whatever day Vercel's period starts (that anchor is **unverified**), so the governor needs no billing date.
- **Reserve:** 400 of the 2,000 stay outside the pipeline's cap: dashboard browsing (research 1c says it counts; how much is **unverified**), any manual operation, and counting differences. Runbook rule: never browse the Blob store in the dashboard; every manual Blob operation goes through the publish CLI, which logs it in `blob_ops`.
- **Lines:** window > **1,200**: alert. Window > **1,450**: alert, publish at most every 4 h (a run publishes only if the served generation is ≥ 3 h 50 min old), and pause the sweep and the audit (storage has room: §4.6). Window + planned > **1,600** (hard cap): **skip the publish**. Outcome `budget_stop`, written to `snapshot:attempt`, alert, exit code 3 (the workflow run goes red). The build itself still runs and is reported. Planned = 1 core + the packs to seal + the deletes due.
- **What a skipped publish looks like:** the served generation ages. After 6 h the web shows "Data delayed" (AC-F7, from `cut_at` age), and after 8 h every member is excluded at request time (AC-F2). Each state is true. This replaces C1's "over budget ⇒ the build fails and alerts, it never skips", which assumed a per-generation budget. A skip keeps Blob alive; burning the quota loses it for 30 days.

### 4.6 Budgets (steady state, 31 days)

**Advanced operations (2,000):**

| Operation | Per month | Basis |
|---|---|---|
| `put` core | 372 | 12 a day |
| `put` sealed pack | 31 | 1 a day; a mid-day seal above 400 rolling is rare |
| `put` first publish | 13 once | ⌈5,000 ÷ 400⌉ packs (+1 core, counted above) |
| `del` sweep | ≤ 403 | one per superseded core and per dead pack; 0 if deletes are free (**unverified**) |
| `list` audit | ≈ 5 | weekly, one page of ≤ 1,000 (≈ 75 live blobs) |
| `head` / `copy` | 0 | never used |
| Recovery reserve | ≤ 10 | re-uploads after a failed run |
| **Pipeline total** | **≈ 834 (worst case), ≈ 431 if deletes are free** | hard cap 1,600 |
| Dashboard and unknowns | reserve 400 | research 1c |

**Simple operations (cache misses, 322 a day):** new files ≈ 13 a day × misses per new file *(assumption: ≤ 2, since functions run in one region; **unverified** whether the Blob CDN adds tiers)* ≈ 26. Re-misses of packs evicted from the CDN cache ≤ 60 a day (a crawl touches every live pack). The D21 daily core check is 1. Pipeline `head` and `get`: 0. **About 26 to 90 a day.** Measured by `blobget:{day}`, which counts every fetch, so it is an upper bound on misses.

**Transfer (330 MB a day):** a cold instance loads the core once per generation (≈ 0.85 MB gz) and, for a job page or click-out, one pack (≤ 160 KB gz). That allows **about 350 cold core loads a day**. Whether Blob transfer also counts CDN hits is **unverified**; this figure assumes it does. The real cold-load rate of Vercel instances is **unknown** and is measured by W10 (`blobget`).

**Storage (1 GB):** 15 retained cores (24 h grace × 12 a day + 3) × 0.85 MB ≈ 13 MB, plus about 60 packs × 80 KB plus 13 × 160 KB ≈ 7 MB: **≈ 20 MB**. With the sweep paused for a whole month: +372 × 0.85 ≈ 316 MB, still under 1 GB.

**Redis (500,000 a month, about 16,129 a day):** the publisher uses 4 commands a run (intent, CAS, attempt, health), 48 a day. The reader uses 1 `HGET` per request outside the 30 s memo, plus 1 `INCR` per Blob fetch. Worst case 4 commands per view with the existing 3 (architecture §6), so **N ≤ (16,129 − 3,000 − 48) ÷ 4 ≈ 3,270 views a day**, down from research's 4,300. The memo raises this under bursts. State it in research §6.3.

**Neon egress (≈ 13 MB per publish):** the publisher reads `snapshot_details` (≈ 5,000 × 100 B = 0.5 MB) and the previous details index sidecar (≈ 0.5 MB): ≈ 1 MB per publish.

### 4.7 Publish algorithm (D14b), one run

The publish runs once per run window, in one job after the shards commit (an Actions `concurrency` group; the fence covers a race anyway).

0. **Reconcile first.** Read `snapshot_pointer` and its `snapshot_generations` row, then `HGET snapshot:current`. If Postgres is ahead and that core is `uploaded`, run the CAS with Postgres's stored `pointer` (0 Blob ops) and record the outcome. If Redis is ahead of Postgres, that is impossible by construction: alert and stop.
1. **Build** (D14a, unchanged) into the `CompositeStore`. `policy_moved` stops here with no Blob op.
2. **Pack** (pure, §4.4): the core bytes, the packs to seal, the ledger changes, and **planned ops**.
3. **Governor** (§4.5). Stop or degrade here, before any upload.
4. **Intent in the ledger** (one transaction): `snapshot_generations` row `staged`; `snapshot_blobs` rows `staged` for the core and every new pack (a path already `uploaded` is skipped).
5. **Upload:** packs first, then the core (the core names the packs, so they must exist first). Each `put` gets a `blob_ops` row before the call and its outcome after it, and its ledger row becomes `uploaded`. On a refused `put`: retry once for a transient error; a quota or limit error is `blob_quota` (§4.8): stop every further Blob call this run. If an "already exists" answer comes for a hash path, treat it as uploaded (same name, same bytes; whether that answer is itself counted is **unverified**, and it is counted anyway).
6. **Fence** (one transaction, backlog 236 e): `SELECT … FROM active_policy_version FOR SHARE`, compare the cut's identity in `policy.json` (label, `activated_at`, field-policy digest, details-index hash) with the row. If it moved: generation `abandoned`, stop; the uploaded files become unreferenced and are swept. Then `UPDATE snapshot_pointer SET g = $g, cut_at = $cut WHERE cut_at < $cut`. Zero rows means a newer generation won: `abandoned`, stop. In the same transaction: generation `fenced` with its `pointer` JSON, `snapshot_blob_refs` rows, `snapshot_details` updated, the previous served generation gets `superseded_at = now()`.
7. **Pointer:** `SET snapshot:intent`, then `EVAL` the CAS. `1`: `served_at = now()`. `0`: a newer pointer is already served (log it). A Redis error: retry twice, then leave it to step 0 of the next run (the probe alerts after 30 min, §4.9).
8. **Revalidate:** POST to the web's authenticated revalidate route (W10b), one function invocation. A failure is logged and not fatal: pages are `force-dynamic` and `s-maxage` ≤ 300 s bounds any cached page (C1).
9. **Report keys:** `SET snapshot:health` and `SET snapshot:attempt` (outcome, window, cap).
10. **Sweep** (the first run after 03:00 UTC, skipped above 1,450). Delete every `snapshot_blobs` row that is `uploaded`, `staged` or `orphan`, older than 24 h, and referenced by no generation that is served now, or was served within the last 24 h, or is among the last 3 fenced. `del` in calls of ≤ 100 URLs, counted per URL until S2b says otherwise; rows become `deleted`. No `list` is needed: every upload attempt has a ledger row from step 4.
11. **Audit** (weekly, skipped above 1,450): one paginated `list({ prefix: 's/v1/' })`. Any path not in the ledger is inserted as `orphan` (swept after 24 h); any ledger row `uploaded` but missing from the list is an alert (the served core missing is an incident).

### 4.8 First publish, failures and recovery

| Case | State left | What happens next | Blob cost |
|---|---|---|---|
| **First publish** (empty ledger, `snapshot_pointer` at `-infinity`, no `snapshot:current`) | — | All 5,000 details are new, so `rolling` > 400 → seal 13 packs + 1 core; the fence passes; the CAS sets the key | 14 puts |
| Ledger lost, or a new Blob store | — | Same as the first publish; old blobs are found by the audit and swept as orphans | 14 + the audit |
| Crash before step 5 | ledger `staged` | Normal next run; staged rows swept after 24 h (a `del` of a path that was never uploaded: whether it counts is **unverified**, and it is counted) | 0 |
| Crash during step 5 | some packs `uploaded` | The next run usually rebuilds identical packs (same hash, so no re-upload); the core differs and the old one is swept | ≤ packs + 1 wasted |
| `policy_moved` at the fence, or a newer generation won | uploaded, unreferenced | Swept after 24 h | the wasted puts |
| Crash between the fence and the CAS | Postgres `g`, Redis `g − 1` | Step 0 of the next run serves Postgres's pointer; D21 alerts if `snapshot:intent.g > current.g` for > 30 min | 0 |
| Redis quota (500k) or outage | the web cannot read the pointer | W10 keeps the **last good pointer** in instance memory and applies expiry per request (honest, §4.10 open point); without one, every page shows its unavailable or delayed state; the pipeline's CAS fails and step 0 repairs on recovery | 0 |
| **Blob quota exhausted** (an error on `put`, or the reader's fetches fail) | Blob gone for 30 days (1f) | Pipeline: outcome `blob_quota`, stop all Blob calls, alert. Web: warm instances serve their in-memory core until its members expire (≤ 8 h, true); after that, cold loads fail closed: Roles renders the delayed state with "Data delayed" and **no list** (never an empty list that reads as zero roles), the job page renders unavailable, `/out` answers 503. Recovery: wait 30 days, or the founder approves plan B (§3.4, 2a), which is a pipeline change only because the pointer carries absolute URLs | — |
| Core over 4 MB gz | — | Refused before upload (`core_too_large`), alert; the served generation ages honestly; a sharding row follows | 0 |

### 4.9 What D21's probe and the weekly report need

The probe runs on Vercel and has no database credentials (architecture §8), so **it cannot compare with Postgres** as C7 says today. It reads only Redis: `snapshot:current` (alert when `cut_at` is older than 6 h), `snapshot:intent` against `current` (alert when `intent.g > current.g` for more than 30 min), `snapshot:attempt` (alert on `budget_stop`, `blob_quota`, `core_too_large`, or on no attempt for more than 3 h, which means a missed run), `snapshot:health` (C7's per-source counters), and `blobget:{today}` (alert above 200, against 322). Once a day it fetches the served core and checks its hash (≤ 1 simple op, about 0.85 MB of transfer). The repair stays with the pipeline (§4.7 step 0).

The weekly report (D20 input) gains: the advanced-op window and its projection, broken down by op; uploaded bytes; the storage estimate (Σ `bytes` of rows not `deleted`); reader fetches a day (drained `blobget`); publishes served, skipped and degraded; and one checklist line: once a month, compare the window with the Vercel usage page (a human step: there is no usage API in research §6).

### 4.10 What W10 changes

- `source.ts`: a `PinnedSnapshot` per request. Read the pointer (`HGET snapshot:current json`, memo 30 s per instance; a 30 s old pointer only delays a new generation, because expiry is still computed per request). Load the core by URL (allow-listed origin), memo per instance keyed by `sha256`, gunzip, check the hash of the decompressed bytes, zod-parse once, `INCR blobget:{day}`. Fail closed on a missing file, a hash mismatch or a parse error.
- **Details become lazy.** `SnapshotSource.details` stays a record, so `lib/data` stays synchronous. The route calls `await pinned.ensureDetails(ids)` (the job id and its similar ids, or the click-out id) before `getJob` or `resolveOut`, which loads at most a few packs, each memoised by hash. `activeRowsWithReceipts` attaches `detail` to every active row (`lib/data/index.ts:305`); a grep finds no reader of that field, so W10 removes it (to verify in W10).
- The Roles page needs only the core; the company page only the core.
- **Open point for the Lead (not settled here):** using the last good pointer when Redis fails. I read it as allowed, because C1 forbids serving *expired* member data, and expiry is applied per request. It is not stale-while-revalidate. If the Lead reads C1 otherwise, the reader fails closed instead.

---

## 5. Rows (each ≤ 2 h, AC IDs to carry into the briefs)

| Row | Role | Scope | Depends |
|---|---|---|---|
| **D14b-1 Packer and schemas** (≈ 2 h) | Pipeline builder | `Pointer`, `CoreBlob`, `PackBlob` in `lib/data/schema.ts`; the pure packer of §4.4 (`pipeline/publish/pack.ts`); deterministic gzip; measured sizes on the real corpus | D14a |
| **D14b-2 Ledger and store** (≈ 2 h) | Pipeline builder | Migration (§4.1 tables, up and down); `CompositeStore`; `readPrevious` across a fresh local directory | D14b-1 |
| **D14b-3 Publisher** (≈ 2 h) | Pipeline builder | `BlobPort` (`put`, `del`, `list`), `PointerPort` (`hget`, `set`, `evalCas`) and a `revalidate` port, with in-memory fakes; governor; steps 0 to 9; fault injection at every step | D14b-2 |
| **D14b-4 Retention** (≈ 1.5 h) | Pipeline builder | Sweep, audit, weekly report lines (D20 input) | D14b-3 |
| **D14b-5 Live adapters** (≈ 1.5 h, the staging run gated on L1 tokens and on S2b) | Pipeline builder | `@vercel/blob` and Upstash REST adapters, `npm run publish` (local-only guard plus the D29 remote switch pattern), env names, the workflow step (D17) | D14b-4, S2b, L1 |
| **W10a Reader** (≈ 2 h) | Builder | §4.10 reader, memoisation, lazy packs, allow-list, `blobget`, `SOURCE_IS_FIXTURE` flip behind an env switch | D14b-1 (schemas); fixtures from the packer |
| **W10b States and revalidate** (≈ 1.5 h) | Builder | Fail-closed rendering when the core or a pack cannot load; the authenticated revalidate route; cold-load timing | W10a |
| **S2b Research** (docs, ≈ 1 h) | research agent | §9 | — |

Acceptance criteria:

- **AC-PUB-1** Same cut, ledger and day give byte-identical core and packs (a test runs the packer twice).
- **AC-PUB-2** Every result member has exactly one `details.index` entry; `rolling` holds exactly the `-1` ids; no departed id is indexed; a closed id is in the tombstones and not in the index.
- **AC-PUB-3** Seal rules: the day change and > 400 each seal; packs ≤ 400; re-home moves only packs under 25 % live and never makes `rolling` exceed 400.
- **AC-PUB-4** The core parses with `CoreBlob`; every member's receipt comes from the core's `receipts`; the D14a contract test (public read = `visible_postings` at the cut) passes through a core → `SnapshotSource` adapter.
- **AC-PUB-5** The sizes of the core (raw, gz) and of each pack are measured on `realCorpus` and written in the row's report; a core over 4 MB gz is refused (`core_too_large`).
- **AC-PUB-6** Planned ops per publish = 1 + new packs (+ deletes when the sweep is due) and are returned by the packer.
- **AC-PUB-7** The migration applies and reverses on a local Postgres; the tables, keys and states are exactly §4.1.
- **AC-PUB-8** A build on an empty local directory, with sidecars from a previous run only in Postgres, gives the same known ids and tombstones as a build with the full local store.
- **AC-PUB-9** No path the builder writes outside the sidecars is ever sent to Postgres; sidecars older than the last 5 generations are removed.
- **AC-PUB-10** The fakes record every call; the fake `BlobPort` refuses `head` and has no `get` (the publisher must not use them).
- **AC-PUB-11** The governor skips the publish (`budget_stop`, exit code 3, no `put`) when window + planned > 1,600; above 1,450 it degrades to 4 h and pauses the sweep; above 1,200 it alerts. Tested with a seeded `blob_ops`.
- **AC-PUB-12** Every Blob call has a `blob_ops` row before the call; failed calls are counted.
- **AC-PUB-13** Packs are uploaded before the core; an already-`uploaded` path is never re-uploaded.
- **AC-PUB-14** The fence takes the policy row lock and refuses a moved identity (`abandoned`); a lost `cut_at` race is `abandoned`; neither touches Redis.
- **AC-PUB-15** The CAS never moves `snapshot:current` backwards (tests: an older `cut_at`, an equal `cut_at` with a lower `g`, an absent key).
- **AC-PUB-16** Fault injection at each step of §4.7 leaves a state that the next run repairs as in §4.8, with no wrong pointer, at any point.
- **AC-PUB-17** A quota error on `put` stops every further Blob call in the run and writes `blob_quota`.
- **AC-PUB-18** `snapshot:attempt` and `snapshot:health` are written on every outcome, including stops.
- **AC-PUB-19** The sweep deletes only blobs older than 24 h that no generation served within 24 h, or among the last 3 fenced, references; it never calls `list`.
- **AC-PUB-20** The sweep and the audit are skipped above 1,450.
- **AC-PUB-21** The audit marks unknown paths `orphan` and alerts on a missing `uploaded` path.
- **AC-PUB-22** The weekly report lines of §4.9 come from tables; when there is no data they read `unavailable`, never 0.
- **AC-PUB-23** A soak test over 31 simulated days at 12 publishes a day (fakes, synthetic churn of 150 new + 50 changed a day) stays at or under 900 counted ops, with deletes counted.
- **AC-PUB-24** The live adapters use exactly the options in §4.1 (confirmed by S2b) and no multipart.
- **AC-PUB-25** `npm run publish --dry` prints the plan and planned ops without a network call.
- **AC-PUB-26** No token is printed or logged; tokens come only from the environment (the D29 pattern).
- **AC-PUB-27** One staging publish (founder present, L1) shows the served pointer, the core hash check and the governor's window in the summary.
- **AC-RD-1** One pointer read per request outside the 30 s memo; the generation is pinned for the whole request.
- **AC-RD-2** The core is fetched once per instance per hash, the decompressed hash is checked and zod parses it; a mismatch fails closed.
- **AC-RD-3** `ensureDetails` loads only the packs of the requested ids, memoised by hash; a missing pack makes the job page unavailable and `/out` answer 503.
- **AC-RD-4** Only allow-listed origins are fetched.
- **AC-RD-5** `blobget:{day}` is incremented once per Blob fetch, never per request.
- **AC-RD-6** Redis failure: the last good pointer is used with per-request expiry (or fail closed, per the Lead's call); no pointer means the unavailable or delayed state.
- **AC-RD-7** "Data delayed" is shown from `cut_at` age > 6 h (AC-F7).
- **AC-RD-8** No `ActiveRow.detail` remains.
- **AC-RD-9** When the core cannot load, Roles renders the delayed state with no list and no zero count, `noindex`.
- **AC-RD-10** The revalidate route accepts only the shared secret, is `no-store`, and returns 204.
- **AC-RD-11** Cold-load time (fetch + gunzip + hash + parse) of the corpus core is measured and reported against LCP ≤ 1,500 ms on `/` (C1 performance budget).
- **AC-RD-12** No browser request ever goes to a Blob URL (an e2e test inspects network requests).
- **AC-RD-13** The fixture path still works with `SOURCE_IS_FIXTURE` true.

D21 (add to its brief): **AC-PR-1** to **AC-PR-5** are the five probe checks of §4.9, each with an alert and a recovery signal.

---

## 6. Monthly write budget in one line per decision point

Normal: ≈ 431 (deletes free) to ≈ 834 (deletes counted). Alert at 1,200. Degrade and pause the sweep at 1,450. Hard stop at 1,600. Reserve 400. Blob's own stop at 2,000.

---

## 7. Changes to write (the Lead writes them; I edited nothing)

**`docs/contracts.md` C1:**
1. *Publication, recoverable:* (1) upload the packs, then the core, immutable and content-addressed (`s/v1/…/{sha256}.json.gz`), after a ledger intent; (2) the fence, now under the policy-row lock with the `policy.json` identity compared (236 e); (3) **the reader pointer is the Redis hash `snapshot:current`, advanced only by the CAS script**; `manifest.json` in Blob and its `ifMatch` are dropped; (4) revalidate, not fatal. The reconciler is the pipeline's own step 0. The probe detects a mismatch through `snapshot:intent`.
2. *What a blob holds:* one core per generation and sealed detail packs; receipts live in the core; "renewing a receipt never rewrites a detail blob" still holds, at pack level; per-detail content addressing is replaced by the pack hash plus `snapshot_details`.
3. *Publish budget and retention:* the rolling 31-day governor with 1,200 / 1,450 / 1,600 and the 400 reserve; **an over-budget publish is skipped with an alert** (replaces "never skips"); retention unchanged (24 h grace, last 3), swept from the ledger, `list` only in the weekly audit.
4. *Schema:* `Pointer`, `CoreBlob`, `PackBlob`; `known_ids` moves from the manifest into the core; the manifest's per-file pointers are replaced by one core pointer.
5. *D14a as built:* add the `CompositeStore` note; the builder must never get a remote store (one `has` per member).
6. *`lib/data` as built:* `ensureDetails` before `getJob` and `resolveOut`; `ActiveRow.detail` removed.

**C7:** the probe reads Redis keys, not Postgres (§4.9); the repair is the pipeline's.

**`docs/architecture.md`:** §1 read path (one core per generation and daily packs on Blob, the pointer in Redis, files gzip-compressed, browsers never fetch Blob); §6 metrics (`blobget:{day}`); §7 Blob line (≈ 20 MB stored, ≈ 320 MB uploaded a month, ≤ 834 advanced ops); §8 secrets (the web gets a Redis read access for `snapshot:current` and `INCR` on `blobget:*`; the pipeline holds the Blob read-write token and a Redis write token).

**`docs/research.md` §6.3:** replace "Blob writes a day: at most about 60 (5 per publish)" with this design's ≈ 13 a day; correct the view envelope to ≈ 3,270 a day (4 Redis commands per view, worst case); add "bytes published a day ≈ 10 MB" (measured row size, not 200 KB).

**Backlog:** close 236 b (writes; the 100,000 case stays open as sharding) and 236 d; add the logo problem (below).

---

## 8. What I could not settle

1. **Logos break the budget if each one is a blob.** Architecture §4.7b stores each logo in Blob: 1,000 logos at launch would be **1,000 uploads**, half the month, and about 20 a month after that. This is outside D14b's scope, but it must be decided before the enrichment publishes. My proposal for the Lead: logo packs of ≤ 100 (≈ 10 uploads at launch), served through a route that reads the pack, or no logos in R1 (initials).
2. **Whether `del`, a refused `put`, multipart parts and `list` pages count as advanced ops**, and how much dashboard browsing costs. I budgeted the worst case for each.
3. **The cold-load rate of Vercel instances**, which sets the transfer use. W10 measures it.
4. **The gzip ratio and the real core size.** D14b-1 measures them. At a 3:1 ratio the core is ≈ 1.4 MB and the transfer allows ≈ 235 cold loads a day.
5. **Last good pointer on a Redis failure** (§4.10): the Lead's reading of C1.
6. **Plan B host:** GitHub Pages looks feasible with no account and no money, but every figure and term is unverified. A founder decision only if Blob is ever lost.

## 9. What a research row (S2b, docs only) must read

From Vercel's own pages (Blob SDK reference and the usage and pricing page): whether `del` counts and whether one `del([…])` counts once or per URL; whether `put` on an existing path with `allowOverwrite: false` is refused, and whether it counts; the size above which `put` goes multipart and whether parts count; how `list` is counted (per call or per page); the exact option names (`addRandomSuffix`, `allowOverwrite`, `cacheControlMaxAge`, `multipart`) and the default cache age; the CDN behaviour after an overwrite (for option 1c); whether Blob transfer counts cache hits; the Hobby billing period anchor (not needed by the governor, useful for the report). From Upstash: `EVAL` on Free, read-only tokens or ACL for a single key prefix, and whether `EVAL` counts as one command. For plan B, as optional reading: the GitHub Pages limits and Pages terms, the release-asset download terms and limits, Cloudflare R2's free-tier figures and whether a card is needed.
