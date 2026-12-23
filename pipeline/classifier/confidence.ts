/**
 * Confidence constants of the rules role classifier (row D10a). Ordinal, NOT calibrated: there is no gold
 * set before D11a. They are part of the versioned rule tables.
 */

/**
 * The classifier's decision invariant: the lowest confidence an `in_scope` result can carry (and the bound an
 * `uncertain` one stays under). It is NOT the visibility threshold: that is `visibility_settings.min_role_confidence`
 * in the database, which D10c reads; this constant is never the policy.
 */
export const MIN_ROLE_CONFIDENCE = 0.8;

/** An exact role phrase (the taxonomy aliases and the exact extensions). */
export const IN_EXACT = 0.95;
/** A looser phrase, a title that names several roles, or a role from a design department with a bare designer title. */
export const IN_LOOSE = 0.85;
/** `out_of_scope` because an exclude rule fired. */
export const OUT_EXCLUDED = 0.9;
/** `out_of_scope` because no rule fired at all (no design signal). */
export const OUT_NO_SIGNAL = 0.95;
/** `uncertain`: an ambiguous term (a bare `designer`, `design`, `creative`, a design stem in another language). */
export const UNCERTAIN_AMBIGUOUS = 0.5;
/** `uncertain`: an include term against an exclude term, or two unrelated specific roles. */
export const UNCERTAIN_CONFLICT = 0.4;
/** `uncertain`: the input is not a title (over the length cap, or an unknown role in a rule table). */
export const UNCERTAIN_INVALID = 0.3;
