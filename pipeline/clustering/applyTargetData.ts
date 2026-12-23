/**
 * Data for `normaliseApplyTarget` (row D9b, contracts C4). Tables, not logic: change a row here, never in the function.
 * Every query key of an apply link is in exactly one of these places (or in neither, and then the link has NO target):
 * the allow-list that identifies a posting, or the tracking tables that are known not to.
 */

/**
 * The query keys that IDENTIFY a posting on a shared careers page, and so are kept (sorted) in the canonical target.
 * Lower case: a key is compared after `toLowerCase()`, and the target always carries the lower-case name.
 */
export const APPLY_TARGET_KEPT_PARAMS: readonly string[] = ['gh_jid', 'jid', 'job', 'jobid', 'job_id', 'id', 'requisition', 'req', 'reqid', 'req_id'];

/**
 * Query keys that are KNOWN to be tracking and so are dropped. Lower case (compared after `toLowerCase()`). A key that is on
 * neither table is unknown: an unknown parameter may select the posting (`postingId`), so a link that carries one has no
 * target at all (D9b-2d).
 */
export const APPLY_TARGET_TRACKING_PARAMS: readonly string[] = ['ref', 'source', 'gh_src', 'lever-source', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'trk', 'trkcampaign'];

/** Tracking families: any key that STARTS with one of these (lower case) is tracking (`utm_source`, `utm_campaign`, ...). */
export const APPLY_TARGET_TRACKING_PREFIXES: readonly string[] = ['utm_'];
