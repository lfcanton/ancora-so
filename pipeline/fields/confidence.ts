/**
 * Confidence by SOURCE of a field value (row D10b). A rule emits a value only when it is confident, otherwise nothing ("Not stated",
 * principle 1). The three numbers are policy constants, in data, covered by the version digest.
 *
 * - structured: a field of the ATS feed itself (`workplaceRaw`, `employmentTypeRaw`, `salary`): 0.95;
 * - title: a segment or a word of the title the rules read as a whole token: 0.9;
 * - location: the text of a location entry (a remote or hybrid marker, a city, a country): 0.85.
 *
 * `EMISSION_FLOOR` is THE RULES' EMISSION FLOOR, NOT THE POLICY: no fact leaves this package below it (an invariant the tests check on every result).
 * The threshold below which a field is hidden on screen is `field_policy` in the database and the snapshot builder (D14a), never this package.
 */
export const CONFIDENCE_STRUCTURED = 0.95;
export const CONFIDENCE_TITLE = 0.9;
export const CONFIDENCE_LOCATION = 0.85;
export const EMISSION_FLOOR = 0.8;
