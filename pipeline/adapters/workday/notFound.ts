/**
 * `isDefinitiveNotFound` for Workday: ALWAYS FALSE (D26d-4, the Lead's decision after the Checker's finding).
 *
 * The evidence for "this tenant or site is gone" is secondary-sourced and weak (research §2.1c: a wrong tenant answers 422 and a wrong site 404, from
 * sources that were not captured here; the real error bodies were never seen), and a board that is `gone` is never fetched again and its postings are
 * suppressed until a human acts. A generic 422 validation error (Workday changing the body it accepts) would have turned every curated tenant `gone` at
 * once. So Workday never reports a definitive not-found: a 404 reaches the classifier as `not_found` / `not_found_unconfirmed` (it counts toward nothing, the
 * board is retried on the ladder), a 422 or any other status as `failed` / `unexpected_status`, and the board's removal reads as repeated failure: its
 * postings are hidden by the 8 h freshness rule and a human decides (a tenant that moved datacenter or renamed its site looks the same, and neither means
 * the postings are gone). The rule can be turned back on here, with a captured real body and a Workday-specific marker, and nowhere else.
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** A body of at most this many characters would be probed if the rule were ever turned back on; kept so the adapter's probe cap stays one named number. */
export const PROBE_BODY_LIMIT = 4_000;

/** Never definitive (D26d-4). */
export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  void probe; // read by nothing on purpose: no answer is definitive
  return false;
}
