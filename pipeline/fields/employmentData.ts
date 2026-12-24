/**
 * The employment-type vocabulary (row D10b), as DATA. The spec's Type filter has four values: full-time, part-time, contract, internship.
 *
 * STRUCTURED (`EMPLOYMENT_ROWS`): the stored `employmentTypeRaw`, matched on the SQUASHED text (lower case, diacritics folded, letters only: `FullTime`, `Full-time`,
 * `full_time` and `Full Time` are one key `fulltime`). The feeds' real vocabularies: Ashby `FullTime`, `PartTime`, `Contract`, `Intern`, `Temporary` (the enum of its API; the
 * captured samples show `FullTime` and `Intern`), Lever `commitment` (a free text each company fills: `Full-time` in the captured board, others unseen), Recruitee
 * `employment_type_code` (SEEN in the samples: `fulltime`, `fulltime_permanent`, `fulltime_fixed_term`, `internship`; the `parttime_*` codes are by analogy, unverified), Personio `employmentType | schedule` (SEEN: `permanent | full-time`; the adapter joins
 * the two with ` | `; the other words are from its XML documentation, unverified), Greenhouse none. A value that is not in the table is no signal.
 *
 * POLICY (reported, the Lead decides later, backlog): `Temporary` and `Freelance` are NOT mapped to `contract`. Each has an explicit `none` row, so they read as
 * "Not stated" on purpose, and so do `Permanent`, `Regular` and `Fixed term` (they describe the contract, not the hours). A `Werkstudent` and an `Apprenticeship` are mapped to `internship`
 * in the title list (brief), the apprenticeship is not.
 *
 * The TITLE words (the posting's nature, not words inside a name) are the shared table `internshipData.ts`, read by `internship.ts`; the same table gives `junior` in `seniority.ts`.
 *
 * Several words in one value (`permanent | full-time`, `Full-time / Part-time`) are read one by one; two different VALUES are resolved by `EMPLOYMENT_PRECEDENCE`.
 */
import type { EmploymentType } from './types.ts';

export const EMPLOYMENT_ROWS: readonly (readonly [string, EmploymentType | 'none'])[] = [
  // full time
  ['fulltime', 'full_time'], ['fulltimeemployee', 'full_time'], ['fulltimepermanent', 'full_time'], ['fulltimefixedterm', 'full_time'], ['fulltimeorparttime', 'none'], ['vollzeit', 'full_time'], ['tempsplein', 'full_time'], ['tiempocompleto', 'full_time'],
  ['tempointegral', 'full_time'], ['voltijd', 'full_time'], ['pelnyetat', 'full_time'], ['heltid', 'full_time'], ['tempopieno', 'full_time'], ['jornadacompleta', 'full_time'],
  // part time
  ['parttime', 'part_time'], ['parttimeemployee', 'part_time'], ['parttimepermanent', 'part_time'], ['parttimefixedterm', 'part_time'], ['teilzeit', 'part_time'], ['tempspartiel', 'part_time'], ['tiempoparcial', 'part_time'], ['tempoparcial', 'part_time'],
  ['meioperiodo', 'part_time'], ['deeltijd', 'part_time'], ['czescetatu', 'part_time'], ['deltid', 'part_time'], ['tempoparziale', 'part_time'], ['jornadaparcial', 'part_time'],
  // contract
  ['contract', 'contract'], ['contractor', 'contract'], ['contractual', 'contract'], ['kontrakt', 'contract'], ['contrato', 'contract'], ['independentcontractor', 'contract'],
  // internship
  ['intern', 'internship'], ['internship', 'internship'], ['interns', 'internship'], ['praktikum', 'internship'], ['praktikant', 'internship'], ['stage', 'internship'], ['stagiaire', 'internship'],
  ['stagiair', 'internship'], ['becario', 'internship'], ['practicas', 'internship'], ['estagio', 'internship'], ['estagiario', 'internship'], ['tirocinio', 'internship'], ['stagista', 'internship'],
  ['staz', 'internship'], ['praktyka', 'internship'], ['praktik', 'internship'], ['werkstudent', 'internship'], ['workingstudent', 'internship'], ['alternance', 'internship'],
  // deliberately no signal (a decision for the founder, backlog)
  ['temporary', 'none'], ['temp', 'none'], ['freelance', 'none'], ['freelancer', 'none'], ['permanent', 'none'], ['regular', 'none'], ['fixedterm', 'none'], ['seasonal', 'none'],
  ['volunteer', 'none'], ['trainee', 'none'], ['apprentice', 'none'], ['apprenticeship', 'none'], ['other', 'none'], ['unspecified', 'none'],
];

/** When one value names two different types, the first row that applies decides (`full_time` and `part_time` together are a conflict: null). */
export const EMPLOYMENT_PRECEDENCE: readonly string[] = ['internship beats contract beats hours', 'full_time with part_time is a conflict: null'];
