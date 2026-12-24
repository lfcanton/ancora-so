/**
 * The internship vocabulary (row D10b, fix round D10b-7 and D10b-8), as DATA, ONE table for two readers: `employment.ts` (the title says `internship`) and `seniority.ts`
 * (an internship is the entry-level bucket: `junior`). They read it through `internship.ts`, so the two files cannot disagree.
 *
 * A form has a KIND, which says WHERE in the title its words count (a word inside the NAME of something is not the posting's nature):
 * - `word`: the phrase, as whole words, in any segment of the title (`Software Engineer, Internship`, `Werkstudent Audit`, `Meewerkstage bedrijfsadvies`);
 * - `start`: the phrase counts only at the START of a segment (`Prácticas de diseño UX`, `En prácticas`), never in the middle of one (`Analista de Buenas Prácticas de Manufactura`);
 * - `segment`: the phrase counts only as the WHOLE segment (`Stage - Marketing`, `(Stage)`). English `stage` is NOT here at all (`Technician - Sound Stage`, `Stage Manager`),
 *   and a `stage` inside a longer segment is never an internship (`Stage UX Designer` is no signal: the Dutch, French and Italian forms are the compounds below, `Stagiaire` and a whole `Stage` segment).
 * The Dutch forms (D10b-8) are listed one by one: compounds are one word to the matcher. The local words are UNVERIFIED until the D11 gold set measures them.
 */
export type InternshipKind = 'word' | 'start' | 'segment';

export interface InternshipRow {
  readonly id: string;
  readonly kind: InternshipKind;
  readonly language: 'en' | 'es' | 'de' | 'fr' | 'nl' | 'pt' | 'it' | 'pl' | 'sv';
  readonly phrases: readonly string[];
}

export const INTERNSHIP_ROWS: readonly InternshipRow[] = [
  { id: 'en-intern', kind: 'word', language: 'en', phrases: ['intern', 'interns', 'internship', 'internships', 'working student', 'trainee', 'traineeship'] },
  { id: 'de-intern', kind: 'word', language: 'de', phrases: ['werkstudent', 'werkstudentin', 'praktikum', 'pflichtpraktikum', 'praktikant', 'praktikantin'] },
  { id: 'fr-intern', kind: 'word', language: 'fr', phrases: ['stagiaire', 'alternance', 'alternant', 'alternante'] },
  { id: 'fr-it-nl-stage', kind: 'segment', language: 'fr', phrases: ['stage'] },
  { id: 'nl-intern', kind: 'word', language: 'nl', phrases: ['stagiair', 'stagair', 'meewerkstage', 'afstudeerstage', 'afstudeeropdracht', 'snuffelstage', 'afstudeerder'] },
  { id: 'es-intern', kind: 'word', language: 'es', phrases: ['becario', 'becaria', 'practicante', 'pasante'] },
  { id: 'es-practicas', kind: 'start', language: 'es', phrases: ['practicas', 'en practicas'] },
  { id: 'pt-intern', kind: 'word', language: 'pt', phrases: ['estagiario', 'estagiaria', 'estagio'] },
  { id: 'it-intern', kind: 'word', language: 'it', phrases: ['stagista', 'tirocinio', 'tirocinante'] },
  { id: 'pl-intern', kind: 'word', language: 'pl', phrases: ['stazysta', 'stazystka', 'staz', 'praktykant', 'praktykantka', 'praktyki'] },
  { id: 'sv-intern', kind: 'word', language: 'sv', phrases: ['praktikant', 'praktik'] },
];

/** Phrases that contain an internship word and are not an internship (`Internship Coordinator`): consumed first, they give nothing. */
export const INTERNSHIP_INERT: readonly string[] = [
  'intern coordinator', 'internship coordinator', 'intern program', 'internship program', 'internship programme', 'intern programme', 'intern manager', 'internship manager', 'intern recruiter',
  'internship recruiter', 'intern supervisor', 'intern mentor', 'trainee program', 'trainee programme',
];
