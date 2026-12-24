/**
 * Tables of cases for the field-rule tests (row D10b): seniority, employment type, work mode, salary and normalisation. DATA only: they are the pinned corpus of the behaviour
 * fingerprint (`fingerprint.ts`) and the input of the tests. A case marked `real` is a title (or a location) taken word for word from the recorded samples
 * (`realSamples.ts`; `replay.test.ts` proves it is there); every other case is `synthetic`: written by the Pipeline builder to look like a real value, NOT observed in a feed.
 * The local-language cases are UNVERIFIED until the D11 gold set measures them.
 *
 * `testing/` is exempt from the family-neutrality scan of `pipeline/core/neutral.test.ts` (scan 1): the cases ARE real titles and many of them are design titles. The production
 * files of `pipeline/fields/` are not exempt.
 */
import type { EmploymentType, Seniority, WorkMode } from '../types.ts';

export type Language = 'en' | 'es' | 'de' | 'fr' | 'nl' | 'pt' | 'it' | 'pl' | 'sv';
export const LANGUAGES: readonly Language[] = ['en', 'es', 'de', 'fr', 'nl', 'pt', 'it', 'pl', 'sv'];

/** `[title, expected level, 'real'?]` */
export type SeniorityCase = readonly [title: string, level: Seniority | null, real?: 'real'];
/** `[title, 'real'?]`, a title that must give no level. */
export type NoCase = readonly [title: string, real?: 'real'];

export interface LanguageSeniorityCases {
  readonly yes: readonly SeniorityCase[];
  readonly no: readonly NoCase[];
}

export const SENIORITY_LANGUAGE_CASES: Readonly<Record<Language, LanguageSeniorityCases>> = {
  en: {
    yes: [
      ['Senior Product Designer', 'senior'],
      ['Sr. UX Designer', 'senior'],
      ['Junior Designer', 'junior'],
      ['Product Design Intern (2027)', 'junior', 'real'],
      ['Staff Motion Designer, Growth', 'staff', 'real'],
      ['Principal Product Designer, Design Systems Lead', 'principal', 'real'],
      ['Head of Brand', 'head', 'real'],
      ['Director, Product Design', 'director_plus', 'real'],
      ['Product Designer II', 'mid'],
      ['UX Designer III', 'senior'],
      ['Mid-level UX Designer', 'mid'],
      ['Entry Level Product Designer', 'junior'],
      ['Vice President of Design', 'director_plus'],
      ['Web Design Manager', 'manager', 'real'],
      ['Chief Design Officer', 'director_plus'],
      ['Product Designer, New Grad', 'junior', 'real'],
    ],
    no: [
      ['Product Designer'],
      ['Lead Product Designer'],
      ['Designer'],
      ['Seniority Analyst'],
      ['Program Manager'],
      ['Product Manager'],
      ['Account Manager | Mid-Market', 'real'],
      ['Community Manager'],
      ['Delivery Manager'],
      ['Operations Manager'],
      ['Head Start Teacher'],
      ['Chief of Staff'],
      ['Staff Accountant'],
      ['Director of Photography'],
    ],
  },
  es: {
    yes: [
      ['Diseñador de Producto Junior', 'junior'],
      ['Diseñador UX Senior', 'senior'],
      ['Diseñadora UX/UI Sénior', 'senior'],
      ['Becario de Diseño', 'junior'],
      ['Prácticas de Diseño UX', 'junior'],
      ['Director de Diseño', 'director_plus'],
      ['Directora de Producto', 'director_plus'],
      ['Diseñador Semi Senior', 'mid'],
      ['Diseñador Semisenior', 'mid'],
      ['Practicante de UX', 'junior'],
    ],
    no: [
      ['Diseñador de Producto'],
      ['Diseñadora UX/UI'],
      ['Investigador UX'],
      ['Responsable de Diseño'],
      ['Jefe de Equipo'],
      ['Lead Designer'],
      ['Gerente de Proyecto'],
      ['Diseñador Gráfico'],
      ['Diseñador de Interfaces'],
      ['Gestor de Diseño'],
    ],
  },
  de: {
    yes: [
      ['Werkstudent UX Design (m/w/d)', 'junior'],
      ['Praktikum Produktdesign', 'junior'],
      ['Praktikant*in UX', 'junior'],
      ['Senior UX Designer (m/w/d)', 'senior'],
      ['Junior Produktdesigner (m/w/d)', 'junior'],
      ['Design-Manager (m/w/d)', 'manager'],
      ['Direktor Produktdesign', 'director_plus'],
      ['Berufseinsteiger UX Designer', 'junior'],
      ['Geschäftsführer Design', 'director_plus'],
      ['Auszubildende Mediengestaltung', 'junior'],
      ['Volontär Design', 'junior'],
      ['UX Designer II', 'mid'],
      ['Werkstudent Audit', 'junior', 'real'],
    ],
    no: [
      ['UX Designer (m/w/d)'],
      ['Produktdesigner (m/w/d)'],
      ['Teamleiter UX'],
      ['Leiter Design'],
      ['Projektmanager (m/w/d)'],
      ['Produktmanager (m/w/d)'],
      ['Mediengestalter'],
      ['Referent UX'],
    ],
  },
  fr: {
    yes: [
      ['Directeur Design Produit', 'director_plus'],
      ['Directrice UX', 'director_plus'],
      ['Designer UX Junior', 'junior'],
      ['Stagiaire UX Designer (H/F)', 'junior'],
      ['Alternance Product Designer', 'junior'],
      ['Designer Senior (H/F)', 'senior'],
      ['Apprenti Designer', 'junior'],
      ['Débutant UX', 'junior'],
      ['Manager Design', 'manager'],
      ['Design Manager H/F', 'manager'],
      ['Directeur Accountancy & Advies regio West', 'director_plus', 'real'],
    ],
    no: [
      ['Responsable Design'],
      ['Chef de projet UX (H/F)'],
      ['Designer Produit Confirmé'],
      ['Designer UX'],
      ['Chef de produit'],
      ['Lead Designer'],
      ['Designer Graphique'],
      ['Responsable UX'],
      ['Designer Confirmé (H/F)'],
    ],
  },
  nl: {
    yes: [
      ['Junior UX Designer', 'junior'],
      ['Medior Product Designer', 'mid'],
      ['Senior Productontwerper', 'senior'],
      ['Stagiair UX', 'junior'],
      ['Afstudeerstage UX Design', 'junior'],
      ['Werkstudent Design', 'junior'],
      ['Directeur Design', 'director_plus'],
      ['Design Manager', 'manager'],
      ['Medior UX Researcher', 'mid'],
      ['Afstudeerstage Fiscaal', 'junior', 'real'],
    ],
    no: [
      ['UX Designer'],
      ['Productontwerper'],
      ['Projectmanager'],
      ['Productmanager'],
      ['Teamleider'],
      ['Hoofd Design'],
      ['Onderzoeker'],
      ['Accountmanager'],
      ['Adviseur'],
      ['Junior manager Audit', 'real'],
    ],
  },
  pt: {
    yes: [
      ['Designer de Produto Júnior', 'junior'],
      ['Designer UX Pleno', 'mid'],
      ['Designer UX Sênior', 'senior'],
      ['Estagiário de Design', 'junior'],
      ['Estagiária UX', 'junior'],
      ['Diretor de Design', 'director_plus'],
      ['Diretora de Produto', 'director_plus'],
      ['Gestor de Design', 'manager'],
      ['Jovem Aprendiz Design', 'junior'],
      ['Designer Semi Sênior', 'mid'],
    ],
    no: [
      ['Designer de Produto'],
      ['Gerente de Projeto'],
      ['Coordenador de Design'],
      ['Designer UX/UI'],
      ['Líder de Design'],
      ['Analista de UX'],
      ['Designer Gráfico'],
      ['Pesquisador UX'],
    ],
  },
  it: {
    yes: [
      ['Direttore Design', 'director_plus'],
      ['Direttrice Prodotto', 'director_plus'],
      ['Product Designer Junior', 'junior'],
      ['Stagista UX', 'junior'],
      ['Tirocinio Design', 'junior'],
      ['Senior UX Designer', 'senior'],
      ['Apprendista Designer', 'junior'],
      ['Neolaureato Design', 'junior'],
      ['Manager Design', 'manager'],
    ],
    no: [
      ['Responsabile Design'],
      ['Product Designer'],
      ['UX Designer'],
      ['Capo progetto'],
      ['Designer Grafico'],
      ['Project Manager'],
      ['Ricercatore UX'],
      ['Interior Designer'],
    ],
  },
  pl: {
    yes: [
      ['Młodszy Projektant UX', 'junior'],
      ['Starszy Projektant UX', 'senior'],
      ['Dyrektor ds. Produktu', 'director_plus'],
      ['Dyrektorka Design', 'director_plus'],
      ['Stażysta UX', 'junior'],
      ['Praktykant Design', 'junior'],
      ['Junior UX Designer', 'junior'],
      ['Senior Product Designer', 'senior'],
      ['Praktyki Design', 'junior'],
      ['Menedżer Design', 'manager'],
    ],
    no: [
      ['Projektant UX'],
      ['Kierownik Projektu'],
      ['Specjalista UX'],
      ['Projektant Produktu'],
      ['Lead Designer'],
      ['Badacz UX'],
      ['Grafik'],
      ['Product Designer'],
    ],
  },
  sv: {
    yes: [
      ['Praktikant UX Designer', 'junior'],
      ['Senior UX Designer', 'senior'],
      ['Junior Produktdesigner', 'junior'],
      ['Praktik inom design', 'junior'],
      ['Direktör Design', 'director_plus'],
      ['Nyutexaminerad Designer', 'junior'],
      ['Design Manager', 'manager'],
      ['Trainee Design', 'junior'],
      ['Head of Design', 'head'],
    ],
    no: [
      ['UX Designer'],
      ['Produktdesigner'],
      ['Projektledare'],
      ['Chef Design'],
      ['Teamledare'],
      ['Designer'],
      ['Researcher'],
      ['Tjänstedesigner'],
    ],
  },
};

/** The TRAPS of the brief and the ones the samples showed, with the expected level. */
export const SENIORITY_TRAPS: readonly SeniorityCase[] = [
  ['Seniority Analyst', null],
  ['Senior Citizens Advocate', null],
  ['Srinagar Field Designer', null],
  ['Principal Engineer', 'principal'],
  ['Junior Achievement Program Lead', null],
  ['Head Start Teacher', null],
  ['Chief of Staff', null],
  ['Chief of Staff to the CEO', null],
  ['Staff Accountant', null],
  ['Staff Nurse', null],
  ['Support Staff Coordinator', null],
  ['Staff Product Designer', 'staff'],
  ['Staff', null],
  ['Design Director', 'director_plus'],
  ['Director of Photography', null],
  ['Art Director', null],
  ['Creative Director - Campaigns', 'director_plus', 'real'],
  ['Evp Design', 'director_plus'],
  ['Evpx Design', null],
  ['Revps Analyst', null],
  ['VP, Design', 'director_plus'],
  ['Senior Living Concierge', null],
  ['Part II Coordinator', null],
  ['Product Designer Phase II', null],
  ['Support Engineer Level II', null],
  ['Product Designer I', null],
  ['Product Designer IV', null],
  ['Mid Market Account Executive', null],
  ['Mid-Atlantic Regional Designer', null],
  ['Midwest Designer', null],
  ['Intern Program Manager', null],
  ['Internship Coordinator', null],
  ['Graduate Recruiter', null],
  ['Post-Graduate Researcher', null],
  ['International Designer', null],
  ['Internal Tools Designer', null],
  ['Directory Designer', null],
  ['Directorate Analyst', null],
  ['Principal Investigator', null],
  ['Lead Designer', null],
  ['Design Lead', null],
  ['Manager', null],
  ['Program Manager', null],
  ['Project Manager', null],
  ['Product Manager', null],
  ['Account Manager', null],
  ['Community Manager', null],
  ['Delivery Manager', null],
  ['Operations Manager', null],
  ['Design Operations Manager', null],
  ['Senior Program Manager', 'senior'],
  ['Account Manager | Mid-Market', null, 'real'],
  ['Design Manager', 'manager'],
  ['UX Manager', 'manager'],
  ['Research Manager', 'manager'],
  ['Manager of Design', 'manager'],
  ['Manager, Design', 'manager'],
  ['Senior Manager, Research', 'manager'],
  ['Design-Manager', 'manager'],
  ['Gestor de Design', 'manager'],
  ['Manager - Remote', null],
  ['Design Systems Manager', 'manager'],
  ['Associate Design Manager', 'manager'],
  ['Product Design Manager', 'manager'],
  ['Social Media Manager', null],
  ['Customer Success Manager', null],
  ['Seniors Club Designer', null],
  ['Sr Designer', 'senior'],
  ['Srx Designer', null],
  ['SENIOR UX DESIGNER', 'senior'],
  ['ＳＥＮＩＯＲ　Designer', 'senior'],
  ['Ⅱ', null],
  ['Product Designer Ⅱ', 'mid'],
];

/** Two levels in one title: the written precedence. */
export const SENIORITY_PRECEDENCE_CASES: readonly SeniorityCase[] = [
  ['Senior Design Manager', 'manager'],
  ['Senior Manager, Research', 'manager'],
  ['Principal Staff Designer', null],
  ['Senior Staff Designer', 'staff'],
  ['Senior Principal Designer', 'principal'],
  ['Junior Senior Designer', null],
  ['Mid-Senior Level Designer', null],
  ['Junior/Mid Designer', null],
  ['Director, Head of Design', 'director_plus'],
  ['Head of Design, Design Manager', 'head'],
  ['Senior Director, Design', 'director_plus'],
  ['Junior Design Manager', 'manager'],
  ['Staff Designer II', null],
  ['Senior Designer III', 'senior'],
  ['Intern, Senior Designer', null],
  ['Junior Director', 'director_plus'],
  ['Staff Principal Designer', null],
  ['VP Design, Director', 'director_plus'],
];

/** The inputs of the normalisation tests (d): the same title in different clothes must read alike. */
export const NORMALISATION_CASES: readonly (readonly [title: string, level: Seniority | null])[] = [
  ['Senior Product Designer (m/w/d)', 'senior'],
  ['Senior Product Designer (f/m/x)', 'senior'],
  ['Senior Product Designer [w/m/divers]', 'senior'],
  ['Senior Product Designer (all genders)', 'senior'],
  ['Senior Product Designer m/w/d', 'senior'],
  ['Senior Product Designer H/F', 'senior'],
  ['Sénior Product Designer', 'senior'],
  ['SENIOR  PRODUCT   DESIGNER', 'senior'],
  ['senior product designer', 'senior'],
  ['Ｓｅｎｉｏｒ Ｐｒｏｄｕｃｔ Ｄｅｓｉｇｎｅｒ', 'senior'],
  ['Sen\u200Bior Product Designer', 'senior'],
  ['Sen\u00ADior Product Designer', 'senior'],
  ['Senior-Product-Designer', 'senior'],
  ['  Senior Product Designer  ', 'senior'],
  ['Product Designer\t(Senior)', 'senior'],
  ['Stagiaire UX', 'junior'],
  ['Estagiário UX', 'junior'],
  ['ESTAGIÁRIO UX', 'junior'],
  ['Młodszy projektant', 'junior'],
  ['MŁODSZY PROJEKTANT', 'junior'],
  ['', null],
  ['   ', null],
  ['(((((', null],
  ['...---...', null],
  ['(m/w/d)', null],
];

// ---------------------------------------------------------------------------------------------------
// Employment type
// ---------------------------------------------------------------------------------------------------

/** `[employmentTypeRaw, title, expected type, expected source]` */
export type EmploymentCase = readonly [raw: string | null, title: string, expected: EmploymentType | null, source?: 'structured' | 'title'];

export const EMPLOYMENT_CASES: readonly EmploymentCase[] = [
  ['FullTime', 'Designer', 'full_time', 'structured'],
  ['PartTime', 'Designer', 'part_time', 'structured'],
  ['Contract', 'Designer', 'contract', 'structured'],
  ['Intern', 'Designer', 'internship', 'structured'],
  ['Temporary', 'Designer', null],
  ['Freelance', 'Designer', null],
  ['Full-time', 'Administrative Business Partner', 'full_time', 'structured'],
  ['Full Time', 'Designer', 'full_time', 'structured'],
  ['full_time', 'Designer', 'full_time', 'structured'],
  ['Internship', 'Software Engineer, Internship', 'internship', 'structured'],
  ['fulltime', 'Designer', 'full_time', 'structured'],
  ['fulltime_permanent', 'Jurist', 'full_time', 'structured'],
  ['fulltime_fixed_term', 'Support professional', 'full_time', 'structured'],
  ['internship', 'Meewerkstage bedrijfsadvies', 'internship', 'structured'],
  ['permanent | full-time', 'Content Redakteur*in', 'full_time', 'structured'],
  ['permanent | part-time', 'Designer', 'part_time', 'structured'],
  ['intern | full-time', 'Designer', 'internship', 'structured'],
  ['freelance | part-time', 'Designer', 'part_time', 'structured'],
  ['Full-time / Part-time', 'Designer', null],
  ['full-time, part-time', 'Designer', null],
  ['Vollzeit', 'Designer', 'full_time', 'structured'],
  ['Teilzeit', 'Designer', 'part_time', 'structured'],
  ['Temps plein', 'Designer', 'full_time', 'structured'],
  ['Tiempo completo', 'Designer', 'full_time', 'structured'],
  ['Tempo integral', 'Designer', 'full_time', 'structured'],
  ['Voltijd', 'Designer', 'full_time', 'structured'],
  ['Deeltijd', 'Designer', 'part_time', 'structured'],
  ['Praktikum', 'Designer', 'internship', 'structured'],
  ['Contractor', 'Designer', 'contract', 'structured'],
  ['Permanent', 'Designer', null],
  ['Permanent', 'Product Design Intern (2027)', 'internship', 'title'],
  ['unspecified', 'Design Intern', 'internship', 'title'],
  ['gibberish', 'Design Intern', 'internship', 'title'],
  ['FullTime', 'Design Intern', 'full_time', 'structured'],
  ['Contract', 'Werkstudent UX', 'contract', 'structured'],
  [null, 'Product Design Intern (2027)', 'internship', 'title'],
  [null, 'Software Engineer, Internship', 'internship', 'title'],
  [null, 'Werkstudent Audit', 'internship', 'title'],
  [null, 'Praktikum UX Design', 'internship', 'title'],
  [null, 'Stagiaire UX Designer (H/F)', 'internship', 'title'],
  [null, 'Alternance Product Designer', 'internship', 'title'],
  [null, 'Stage UX Designer', null],
  [null, 'UX Designer - Stage', 'internship', 'title'],
  [null, 'Estagiário de Design', 'internship', 'title'],
  [null, 'Practicante de UX', 'internship', 'title'],
  [null, 'Stagista UX', 'internship', 'title'],
  [null, 'Stażysta UX', 'internship', 'title'],
  [null, 'Praktikant UX Designer', 'internship', 'title'],
  [null, 'Stage Manager', null],
  [null, 'Stage Designer', null],
  [null, 'Early Stage Startup Designer', null],
  [null, 'Internship Coordinator', null],
  [null, 'International Designer', null],
  [null, 'Internal Tools Designer', null],
  [null, 'Senior Product Designer', null],
  [null, 'Stage', 'internship', 'title'],
  [null, 'Stage - Marketing', 'internship', 'title'],
  [null, 'Marketing (Stage)', 'internship', 'title'],
  [null, 'Technician - Sound Stage', null],
  [null, 'Meewerkstage bedrijfsadvies', 'internship', 'title'],
  [null, 'Afstudeerstage Fiscaal', 'internship', 'title'],
  [null, 'Traineeship finance Agri & Food', 'internship', 'title'],
  [null, 'Prácticas de Diseño UX', 'internship', 'title'],
  [null, 'Analista de Buenas Prácticas de Manufactura', null],
  ['', 'Designer', null],
  ['  ', 'Designer', null],
];

// ---------------------------------------------------------------------------------------------------
// Work mode
// ---------------------------------------------------------------------------------------------------

export interface WorkModeInputCase {
  readonly title: string;
  readonly location?: string | null;
  readonly locations?: readonly string[];
  readonly workplace?: string | null;
}
export type WorkModeCase = readonly [input: WorkModeInputCase, mode: WorkMode | null, source?: 'structured' | 'title' | 'location', real?: 'real'];

export const WORK_MODE_CASES: readonly WorkModeCase[] = [
  // structured: the real vocabularies
  [{ title: 'Designer', workplace: 'Remote' }, 'remote', 'structured'],
  [{ title: 'Designer', workplace: 'Hybrid' }, 'hybrid', 'structured'],
  [{ title: 'Designer', workplace: 'OnSite' }, 'onsite', 'structured'],
  [{ title: 'Designer', workplace: 'onsite' }, 'onsite', 'structured'],
  [{ title: 'Designer', workplace: 'hybrid' }, 'hybrid', 'structured'],
  [{ title: 'Designer', workplace: 'remote' }, 'remote', 'structured'],
  [{ title: 'Designer', workplace: 'on_site' }, 'onsite', 'structured'],
  [{ title: 'Designer', workplace: 'On-site' }, 'onsite', 'structured'],
  [{ title: 'Designer', workplace: 'unspecified' }, null],
  [{ title: 'Designer', workplace: 'Unspecified' }, null],
  [{ title: 'Designer', workplace: 'flexible' }, null],
  [{ title: 'Designer', workplace: '' }, null],
  [{ title: 'Designer', workplace: null }, null],
  // the structured value wins over everything else
  [{ title: 'Designer (Remote)', workplace: 'Hybrid' }, 'hybrid', 'structured'],
  [{ title: 'Designer (Hybrid)', workplace: 'OnSite', location: 'Remote' }, 'onsite', 'structured'],
  [{ title: 'Designer', workplace: 'unspecified', location: 'Remote' }, 'remote', 'location'],
  [{ title: 'Designer (Hybrid)', workplace: 'unspecified' }, 'hybrid', 'title'],
  [{ title: 'Designer', workplace: 'bogus', location: 'Remote' }, 'remote', 'location'],
  // title segments
  [{ title: 'Product Designer (Remote)' }, 'remote', 'title'],
  [{ title: 'Product Designer [Hybrid]' }, 'hybrid', 'title'],
  [{ title: 'Product Designer - Remote' }, 'remote', 'title'],
  [{ title: 'Product Designer – Hybrid' }, 'hybrid', 'title'],
  [{ title: 'Product Designer — Remote' }, 'remote', 'title'],
  [{ title: 'Product Designer, Remote' }, 'remote', 'title'],
  [{ title: 'Product Designer | Hybrid' }, 'hybrid', 'title'],
  [{ title: 'Product Designer (m/w/d) – Hybrid' }, 'hybrid', 'title'],
  [{ title: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)' }, 'remote', 'title', 'real'],
  [{ title: 'Product Designer (Remote - UK)' }, 'remote', 'title'],
  [{ title: 'Product Designer (Fully Remote)' }, 'remote', 'title'],
  [{ title: 'Product Designer (100% remote)' }, 'remote', 'title'],
  [{ title: 'Product Designer (Anywhere)' }, 'remote', 'title'],
  [{ title: 'Product Designer (On-site)' }, 'onsite', 'title'],
  [{ title: 'Product Designer (Präsenz)' }, 'onsite', 'title'],
  [{ title: 'Product Designer (vor Ort)' }, 'onsite', 'title'],
  [{ title: 'Product Designer - Remote' }, 'remote', 'title'],
  // traps: an inner word is no signal
  [{ title: 'Remote Sensing Engineer' }, null],
  [{ title: 'Remote Support Specialist' }, null],
  [{ title: 'Hybrid Cloud Architect' }, null],
  [{ title: 'Remote Access Specialist, Berlin' }, null],
  [{ title: 'Product Designer, Remote Support' }, null],
  [{ title: 'Onsite Support Engineer' }, null],
  [{ title: 'Product Designer (Remote Sensing)' }, null],
  [{ title: 'Hybrid' }, null],
  [{ title: '(Remote)' }, null],
  [{ title: 'Remote' }, null],
  // two signals in the title: a conflict, and the cascade stops
  [{ title: 'Product Designer (Remote/Hybrid)' }, null],
  [{ title: 'Product Designer (Remote) - Hybrid' }, null],
  [{ title: 'Product Designer (Remote) - Hybrid', location: 'Remote' }, null],
  // the location list
  [{ title: 'Designer', location: 'Remote' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Remote (US)' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Remote - EMEA' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Anywhere' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Home Office' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Distributed' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'London (Hybrid)' }, 'hybrid', 'location'],
  [{ title: 'Designer', locations: ['Remote (US)', 'Remote (Canada)'] }, 'remote', 'location'],
  [{ title: 'Designer', locations: ['London (Hybrid)', 'Berlin (Hybrid)'] }, 'hybrid', 'location'],
  [{ title: 'Designer', locations: ['Remote (US)', 'London (Hybrid)'] }, null],
  [{ title: 'Designer', locations: ['New York, NY (HQ)', 'Remote (Canada)', 'Remote (US)', 'Miami, FL'] }, null, undefined, 'real'],
  [{ title: 'Designer', locations: ['Remote (US)', 'Remote (Canada)', 'San Francisco, CA', 'New York, NY (HQ)'] }, null, undefined, 'real'],
  [{ title: 'Designer', location: 'Berlin' }, null],
  [{ title: 'Designer', location: 'Berlin, Germany' }, null],
  [{ title: 'Designer', location: 'Berlin (On-site)' }, null],
  [{ title: 'Designer', location: 'Remote', locations: [] }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Berlin', locations: ['Remote'] }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Remote • Hybrid' }, null],
  [{ title: 'Designer', location: 'Remote • Remote - US' }, 'remote', 'location'],
  [{ title: 'Designer', location: 'Remote Sensing Lab' }, null],
  [{ title: 'Designer', location: '' }, null],
  [{ title: 'Designer', location: null }, null],
  // title beats location, and a contradiction is recorded
  [{ title: 'Designer (Hybrid)', location: 'Remote' }, 'hybrid', 'title'],
  [{ title: 'Designer (Remote)', location: 'London (Hybrid)' }, 'remote', 'title'],
];

/** `[title, mode]` yes and `title` no, per language: 8 or more of each (the phrase rows of `workModeData.ts`). */
export interface LanguageWorkModeCases {
  readonly yes: readonly (readonly [title: string, mode: WorkMode])[];
  readonly no: readonly string[];
}

export const WORK_MODE_LANGUAGE_CASES: Readonly<Record<Language, LanguageWorkModeCases>> = {
  en: {
    yes: [
      ['UX Designer (Remote)', 'remote'],
      ['UX Designer - Remote', 'remote'],
      ['UX Designer (Hybrid)', 'hybrid'],
      ['UX Designer, Hybrid', 'hybrid'],
      ['UX Designer | On-site', 'onsite'],
      ['UX Designer (Work from home)', 'remote'],
      ['UX Designer [Remote first]', 'remote'],
      ['UX Designer (Home Office)', 'remote'],
      ['UX Designer (In office)', 'onsite'],
    ],
    no: ['Remote Sensing Engineer', 'Remote Support Specialist', 'Hybrid Cloud Architect', 'UX Designer', 'Onsite Support Engineer', 'Work From Home Coordinator', 'Hybrid Vehicle Engineer', 'Remote Control Technician'],
  },
  es: {
    yes: [
      ['Diseñador UX (Remoto)', 'remote'],
      ['Diseñador UX - Remoto', 'remote'],
      ['Diseñador UX (Híbrido)', 'hybrid'],
      ['Diseñador UX | Presencial', 'onsite'],
      ['Diseñador UX (Teletrabajo)', 'remote'],
      ['Diseñador UX (100% remoto)', 'remote'],
      ['Diseñador UX (Trabajo a distancia)', 'remote'],
      ['Diseñador UX, Híbrido', 'hybrid'],
      ['Diseñadora UX (Trabajo presencial)', 'onsite'],
    ],
    no: ['Diseñador Remoto de Interiores', 'Diseñador UX', 'Técnico de Teletrabajo', 'Diseñador Híbrido de Moda', 'Diseñador de Interfaces', 'Presencial Digital Manager', 'Remota Systems Engineer', 'Diseñador de Producto'],
  },
  de: {
    yes: [
      ['UX Designer (m/w/d) – Hybrid', 'hybrid'],
      ['UX Designer (m/w/d) (Remote/Homeoffice)', 'remote'],
      ['UX Designer (Homeoffice)', 'remote'],
      ['UX Designer (Mobiles Arbeiten)', 'remote'],
      ['UX Designer - Präsenz', 'onsite'],
      ['UX Designer (vor Ort)', 'onsite'],
      ['UX Designer (m/w/d), Remote', 'remote'],
      ['UX Designer (Hybrides Arbeiten)', 'hybrid'],
      ['UX Designer | Telearbeit', 'remote'],
    ],
    no: ['Homeoffice Koordinator', 'UX Designer (m/w/d)', 'Hybrid Cloud Engineer (m/w/d)', 'Präsenz Manager', 'Remote Sensing Spezialist', 'Vor Ort Techniker', 'Produktdesigner', 'Mobile Arbeit Berater'],
  },
  fr: {
    yes: [
      ['Designer UX (Télétravail)', 'remote'],
      ['Designer UX - À distance', 'remote'],
      ['Designer UX (Hybride)', 'hybrid'],
      ['Designer UX (H/F) - Hybride', 'hybrid'],
      ['Designer UX | Sur site', 'onsite'],
      ['Designer UX (Présentiel)', 'onsite'],
      ['Designer UX, Full remote', 'remote'],
      ['Designer UX (Télétravail complet)', 'remote'],
      ['Designer UX (100% télétravail)', 'remote'],
    ],
    no: ['Technicien à distance', 'Designer UX', 'Chargé de Télétravail', 'Hybride Cloud Architecte', 'Designer Produit', 'Responsable Présentiel', 'Designer Sur Site Interne', 'Conseiller Télétravail'],
  },
  nl: {
    yes: [
      ['UX Designer (Thuiswerk)', 'remote'],
      ['UX Designer - Thuiswerken', 'remote'],
      ['UX Designer (Hybride)', 'hybrid'],
      ['UX Designer (Hybride werken)', 'hybrid'],
      ['UX Designer | Op locatie', 'onsite'],
      ['UX Designer (Ter plaatse)', 'onsite'],
      ['UX Designer, Op afstand', 'remote'],
      ['UX Designer (Werken op afstand)', 'remote'],
      ['UX Designer (Volledig remote)', 'remote'],
    ],
    no: ['Thuiswerk Coördinator', 'UX Designer', 'Hybride Cloud Architect', 'Op Afstand Beheerder', 'Productontwerper', 'Op Locatie Monteur', 'Medewerker Thuiswerken', 'Ter Plaatse Inspecteur'],
  },
  pt: {
    yes: [
      ['Designer UX (Remoto)', 'remote'],
      ['Designer UX - Remoto', 'remote'],
      ['Designer UX (Híbrido)', 'hybrid'],
      ['Designer UX | Presencial', 'onsite'],
      ['Designer UX (Home Office)', 'remote'],
      ['Designer UX (Trabalho remoto)', 'remote'],
      ['Designer UX (Teletrabalho)', 'remote'],
      ['Designer UX, Trabalho híbrido', 'hybrid'],
      ['Designer UX (100% remoto)', 'remote'],
    ],
    no: ['Designer Remoto de Interiores', 'Designer UX', 'Analista de Teletrabalho', 'Designer de Produto', 'Gerente Híbrido', 'Técnico Presencial de Campo', 'Coordenador Home Office Digital', 'Designer Gráfico'],
  },
  it: {
    yes: [
      ['UX Designer (Remoto)', 'remote'],
      ['UX Designer - Da remoto', 'remote'],
      ['UX Designer (Ibrido)', 'hybrid'],
      ['UX Designer (Smart working)', 'remote'],
      ['UX Designer | In sede', 'onsite'],
      ['UX Designer (In presenza)', 'onsite'],
      ['UX Designer, Lavoro ibrido', 'hybrid'],
      ['UX Designer (Telelavoro)', 'remote'],
      ['UX Designer (100% remoto)', 'remote'],
    ],
    no: ['Tecnico Remoto', 'UX Designer', 'Ibrido Cloud Architect', 'Consulente Smart Working', 'Product Designer', 'Responsabile In Sede Centrale', 'Designer Grafico', 'Capo Progetto'],
  },
  pl: {
    yes: [
      ['Projektant UX (Zdalnie)', 'remote'],
      ['Projektant UX - Zdalnie', 'remote'],
      ['Projektant UX (Hybrydowo)', 'hybrid'],
      ['Projektant UX | Stacjonarnie', 'onsite'],
      ['Projektant UX (Praca zdalna)', 'remote'],
      ['Projektant UX (Praca hybrydowa)', 'hybrid'],
      ['Projektant UX, Zdalnie', 'remote'],
      ['Projektant UX (Praca stacjonarna)', 'onsite'],
      ['Projektant UX (W pełni zdalnie)', 'remote'],
    ],
    no: ['Zdalny Administrator', 'Projektant UX', 'Hybrydowy Cloud Architekt', 'Specjalista Zdalnie Sterowanych Urządzeń', 'Projektant Produktu', 'Stacjonarny Technik Obsługi', 'Praca Zdalna Konsultant', 'Grafik'],
  },
  sv: {
    yes: [
      ['UX Designer (Distans)', 'remote'],
      ['UX Designer - På distans', 'remote'],
      ['UX Designer (Hybrid)', 'hybrid'],
      ['UX Designer | På plats', 'onsite'],
      ['UX Designer (Distansarbete)', 'remote'],
      ['UX Designer, Hybridarbete', 'hybrid'],
      ['UX Designer (Hemarbete)', 'remote'],
      ['UX Designer (Helt remote)', 'remote'],
      ['UX Designer (Arbeta hemifrån)', 'remote'],
    ],
    no: ['Distans Administratör', 'UX Designer', 'Hybrid Cloud Arkitekt', 'Produktdesigner', 'Hemarbete Konsult', 'Tjänstedesigner', 'Projektledare', 'På Plats Tekniker'],
  },
};

// ---------------------------------------------------------------------------------------------------
// Salary
// ---------------------------------------------------------------------------------------------------

export interface SalaryCase {
  readonly name: string;
  readonly input: unknown;
  /** The normalised salary, or null. */
  readonly expected: { min: number | null; max: number | null; currency: string; period: string } | null;
  readonly real?: true;
}

export const SALARY_CASES: readonly SalaryCase[] = [
  { name: 'a real Ashby yearly range', input: { min: 92000, max: 126000, currency: 'GBP', period: 'year' }, expected: { min: 92000, max: 126000, currency: 'GBP', period: 'year' }, real: true },
  { name: 'a real Ashby monthly stipend', input: { min: 12500, max: 12500, currency: 'USD', period: 'month' }, expected: { min: 12500, max: 12500, currency: 'USD', period: 'month' }, real: true },
  { name: 'a real Recruitee max-only', input: { min: null, max: 900, currency: 'EUR', period: 'month' }, expected: { min: null, max: 900, currency: 'EUR', period: 'month' }, real: true },
  { name: 'a real Recruitee range', input: { min: 2655, max: 4140, currency: 'EUR', period: 'month' }, expected: { min: 2655, max: 4140, currency: 'EUR', period: 'month' }, real: true },
  { name: 'week is a real period', input: { min: 800, max: 1000, currency: 'EUR', period: 'week' }, expected: { min: 800, max: 1000, currency: 'EUR', period: 'week' } },
  { name: 'day and hour', input: { min: 40, max: 60, currency: 'CHF', period: 'hour' }, expected: { min: 40, max: 60, currency: 'CHF', period: 'hour' } },
  { name: 'min only', input: { min: 50000, max: null, currency: 'SEK', period: 'year' }, expected: { min: 50000, max: null, currency: 'SEK', period: 'year' } },
  { name: 'min equals max', input: { min: 10, max: 10, currency: 'EUR', period: 'day' }, expected: { min: 10, max: 10, currency: 'EUR', period: 'day' } },
  { name: 'no period (the amount alone is ambiguous: never inferred)', input: { min: 5086, max: 8476, currency: 'EUR', period: null }, expected: null },
  { name: 'a period outside the list', input: { min: 1, max: 2, currency: 'EUR', period: 'fortnight' }, expected: null },
  { name: 'an upper-case period is not repaired', input: { min: 1, max: 2, currency: 'EUR', period: 'YEAR' }, expected: null },
  { name: 'no currency', input: { min: 1, max: 2, currency: null, period: 'year' }, expected: null },
  { name: 'a currency outside the table', input: { min: 1, max: 2, currency: 'XXX', period: 'year' }, expected: null },
  { name: 'a lower-case currency is not repaired', input: { min: 1, max: 2, currency: 'eur', period: 'year' }, expected: null },
  { name: 'a retired currency', input: { min: 1, max: 2, currency: 'HRK', period: 'year' }, expected: null },
  { name: 'both bounds null', input: { min: null, max: null, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'min above max', input: { min: 9, max: 5, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'a fractional min drops the whole salary', input: { min: 12.5, max: 20, currency: 'EUR', period: 'hour' }, expected: null },
  { name: 'a fractional max drops the whole salary', input: { min: 12, max: 20.5, currency: 'EUR', period: 'hour' }, expected: null },
  { name: 'zero is not a pay', input: { min: 0, max: 100, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'a negative amount', input: { min: -5, max: 100, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'above the integer column', input: { min: 1, max: 2_147_483_648, currency: 'IDR', period: 'year' }, expected: null },
  { name: 'the integer column limit itself', input: { min: 1, max: 2_147_483_647, currency: 'IDR', period: 'year' }, expected: { min: 1, max: 2_147_483_647, currency: 'IDR', period: 'year' } },
  { name: 'a numeric string is not a number', input: { min: '50000', max: 60000, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'NaN', input: { min: Number.NaN, max: 60000, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'Infinity', input: { min: 1, max: Number.POSITIVE_INFINITY, currency: 'EUR', period: 'year' }, expected: null },
  { name: 'an array', input: [1, 2], expected: null },
  { name: 'a string', input: 'EUR 50000', expected: null },
  { name: 'a number', input: 5, expected: null },
  { name: 'null', input: null, expected: null },
  { name: 'undefined', input: undefined, expected: null },
  { name: 'an empty object', input: {}, expected: null },
  { name: 'a missing max member', input: { min: 100, currency: 'EUR', period: 'year' }, expected: { min: 100, max: null, currency: 'EUR', period: 'year' } },
];

// ---------------------------------------------------------------------------------------------------
// Per language: employment type and locations (8 or more positive and 8 or more negative each)
// ---------------------------------------------------------------------------------------------------

export interface LanguageEmploymentCases {
  /** `[employmentTypeRaw, title, expected type]` */
  readonly yes: readonly (readonly [raw: string | null, title: string, expected: EmploymentType])[];
  /** `[employmentTypeRaw, title]`: no type. */
  readonly no: readonly (readonly [raw: string | null, title: string])[];
}

export const EMPLOYMENT_LANGUAGE_CASES: Readonly<Record<Language, LanguageEmploymentCases>> = {
  en: {
    yes: [['FullTime', 'Designer', 'full_time'], ['PartTime', 'Designer', 'part_time'], ['Contract', 'Designer', 'contract'], ['Intern', 'Designer', 'internship'], ['Full-time', 'Designer', 'full_time'], ['Part-time', 'Designer', 'part_time'], [null, 'Design Intern', 'internship'], [null, 'Software Engineer, Internship', 'internship'], ['permanent | part-time', 'Designer', 'part_time']],
    no: [['Temporary', 'Designer'], ['Freelance', 'Designer'], ['Permanent', 'Designer'], ['Seasonal', 'Designer'], [null, 'Internal Tools Designer'], [null, 'International Designer'], [null, 'Internship Coordinator'], ['Volunteer', 'Designer']],
  },
  es: {
    yes: [['Tiempo completo', 'Diseñador', 'full_time'], ['Tiempo parcial', 'Diseñador', 'part_time'], ['Jornada completa', 'Diseñador', 'full_time'], ['Jornada parcial', 'Diseñador', 'part_time'], ['Prácticas', 'Diseñador', 'internship'], [null, 'Becario de Diseño', 'internship'], [null, 'Practicante de UX', 'internship'], ['Contrato', 'Diseñador', 'contract']],
    no: [['Indefinido', 'Diseñador'], ['Temporal', 'Diseñador'], ['Autónomo', 'Diseñador'], [null, 'Diseñador UX'], ['Fijo discontinuo', 'Diseñador'], ['Por obra', 'Diseñador'], ['Eventual', 'Diseñador'], ['Voluntariado', 'Diseñador']],
  },
  de: {
    yes: [['Vollzeit', 'Designer', 'full_time'], ['Teilzeit', 'Designer', 'part_time'], ['Praktikum', 'Designer', 'internship'], ['Praktikant', 'Designer', 'internship'], [null, 'Werkstudent UX (m/w/d)', 'internship'], [null, 'Praktikum Produktdesign', 'internship'], ['Werkstudent', 'Designer', 'internship'], ['Kontrakt', 'Designer', 'contract']],
    no: [['Festanstellung', 'Designer'], ['Befristet', 'Designer'], ['Freiberuflich', 'Designer'], ['Minijob', 'Designer'], ['Unbefristet', 'Designer'], [null, 'UX Designer (m/w/d)'], ['Honorar', 'Designer'], ['Zeitarbeit', 'Designer']],
  },
  fr: {
    yes: [['Temps plein', 'Designer', 'full_time'], ['Temps partiel', 'Designer', 'part_time'], ['Stage', 'Designer', 'internship'], ['Stagiaire', 'Designer', 'internship'], [null, 'Stagiaire UX (H/F)', 'internship'], [null, 'Alternance Product Designer', 'internship'], ['Alternance', 'Designer', 'internship'], ['Contractor', 'Designer', 'contract']],
    no: [['CDI', 'Designer'], ['CDD', 'Designer'], ['Freelance', 'Designer'], ['Intérim', 'Designer'], ['Indépendant', 'Designer'], [null, 'Designer UX (H/F)'], ['Saisonnier', 'Designer'], ['Temporaire', 'Designer']],
  },
  nl: {
    yes: [['Voltijd', 'Designer', 'full_time'], ['Deeltijd', 'Designer', 'part_time'], ['Stage', 'Designer', 'internship'], ['Stagiair', 'Designer', 'internship'], [null, 'Stagiair UX', 'internship'], [null, 'Werkstudent Design', 'internship'], ['Werkstudent', 'Designer', 'internship'], [null, 'UX Designer - Stage', 'internship']],
    no: [['Vast', 'Designer'], ['Tijdelijk', 'Designer'], ['Zzp', 'Designer'], ['Uitzend', 'Designer'], ['Detachering', 'Designer'], [null, 'UX Designer'], ['Oproep', 'Designer'], ['Freelance', 'Designer']],
  },
  pt: {
    yes: [['Tempo integral', 'Designer', 'full_time'], ['Tempo parcial', 'Designer', 'part_time'], ['Meio período', 'Designer', 'part_time'], ['Estágio', 'Designer', 'internship'], ['Estagiário', 'Designer', 'internship'], [null, 'Estagiário de Design', 'internship'], [null, 'Estagiária UX', 'internship'], ['Contrato', 'Designer', 'contract']],
    no: [['Efetivo', 'Designer'], ['CLT', 'Designer'], ['PJ', 'Designer'], ['Temporário', 'Designer'], ['Freelancer', 'Designer'], [null, 'Designer UX'], ['Autónomo', 'Designer'], ['Prazo certo', 'Designer']],
  },
  it: {
    yes: [['Tempo pieno', 'Designer', 'full_time'], ['Tempo parziale', 'Designer', 'part_time'], ['Tirocinio', 'Designer', 'internship'], ['Stagista', 'Designer', 'internship'], [null, 'Stagista UX', 'internship'], [null, 'Tirocinio Design', 'internship'], [null, 'Tirocinante UX', 'internship'], ['Contractor', 'Designer', 'contract']],
    no: [['Indeterminato', 'Designer'], ['Determinato', 'Designer'], ['Partita IVA', 'Designer'], ['Collaborazione', 'Designer'], ['Apprendistato', 'Designer'], [null, 'UX Designer'], ['Somministrazione', 'Designer'], ['Freelance', 'Designer']],
  },
  pl: {
    yes: [['Pełny etat', 'Projektant', 'full_time'], ['Część etatu', 'Projektant', 'part_time'], ['Praktyka', 'Projektant', 'internship'], [null, 'Stażysta UX', 'internship'], [null, 'Praktykant Design', 'internship'], [null, 'Praktyki UX', 'internship'], ['Staż', 'Projektant', 'internship'], ['Kontrakt', 'Projektant', 'contract']],
    no: [['Umowa o pracę', 'Projektant'], ['B2B', 'Projektant'], ['Umowa zlecenie', 'Projektant'], ['Umowa o dzieło', 'Projektant'], ['Zlecenie', 'Projektant'], [null, 'Projektant UX'], ['Tymczasowa', 'Projektant'], ['Freelance', 'Projektant']],
  },
  sv: {
    yes: [['Heltid', 'Designer', 'full_time'], ['Deltid', 'Designer', 'part_time'], ['Praktik', 'Designer', 'internship'], [null, 'Praktikant UX Designer', 'internship'], [null, 'Praktik inom design', 'internship'], ['Praktikant', 'Designer', 'internship'], ['Kontrakt', 'Designer', 'contract'], [null, 'Praktikant', 'internship']],
    no: [['Tillsvidare', 'Designer'], ['Visstid', 'Designer'], ['Timanställning', 'Designer'], ['Vikariat', 'Designer'], ['Frilans', 'Designer'], [null, 'UX Designer'], ['Konsult', 'Designer'], ['Provanställning', 'Designer']],
  },
};

export interface LanguageLocationCases {
  /** `[entry, country or null, remote]`: the first sub-location must have this country and this remote marker. */
  readonly yes: readonly (readonly [entry: string, country: string | null, remote: boolean])[];
  /** `entry`: no country and no remote marker. */
  readonly no: readonly string[];
}

export const LOCATION_LANGUAGE_CASES: Readonly<Record<Language, LanguageLocationCases>> = {
  en: {
    yes: [['London, United Kingdom', 'GB', false], ['Berlin, Germany', 'DE', false], ['Remote (US)', 'US', true], ['Toronto, Canada', 'CA', false], ['Sydney, Australia', 'AU', false], ['Dublin, Ireland', 'IE', false], ['New York, United States', 'US', false], ['Remote - Spain', 'ES', true]],
    no: ['Cambridge', 'Valencia', 'Multiple Locations', 'EMEA', 'Europe', 'TBD', 'Zzyzx', 'Flexible'],
  },
  es: {
    yes: [['Madrid, España', 'ES', false], ['Barcelona, Spain', 'ES', false], ['Ciudad de México, México', 'MX', false], ['Buenos Aires, Argentina', 'AR', false], ['Bogotá, Colombia', 'CO', false], ['Lima, Perú', 'PE', false], ['Santiago, Chile', 'CL', false], ['Remoto - España', 'ES', true]],
    no: ['Varias ubicaciones', 'Cualquier ciudad', 'Zona norte', 'Oficina central', 'Valencia', 'Cambridge', 'Sin especificar', 'Zzyzx'],
  },
  de: {
    yes: [['Berlin, Deutschland', 'DE', false], ['Wien, Österreich', 'AT', false], ['Zürich, Schweiz', 'CH', false], ['München', 'DE', false], ['Hamburg', 'DE', false], ['Köln, Deutschland', 'DE', false], ['Remote, Deutschland', 'DE', true], ['Homeoffice, Österreich', 'AT', true]],
    no: ['Mehrere Standorte', 'Deutschlandweit', 'Zzyzx', 'Bundesweit', 'Standort flexibel', 'Hauptsitz', 'Valencia', 'Cambridge'],
  },
  fr: {
    yes: [['Paris, France', 'FR', false], ['Lyon, France', 'FR', false], ['Bruxelles, Belgique', 'BE', false], ['Genève, Suisse', 'CH', false], ['Montréal, Canada', 'CA', false], ['Marseille', 'FR', false], ['Télétravail, France', 'FR', true], ['À distance - France', 'FR', true]],
    no: ['Plusieurs sites', 'France entière', 'Zzyzx', 'Siège', 'Cambridge', 'Valencia', 'Partout', 'Non précisé'],
  },
  nl: {
    yes: [['Amsterdam, Nederland', 'NL', false], ['Rotterdam, Nederland', 'NL', false], ['Utrecht', 'NL', false], ['Brussel, België', 'BE', false], ['Eindhoven, Noord-Brabant, Nederland', 'NL', false], ['Thuiswerk, Nederland', 'NL', true], ['Op afstand, Nederland', 'NL', true], ['Antwerpen, België', 'BE', false]],
    no: ['Meerdere locaties', 'Heel Nederland', 'Zzyzx', 'Hoofdkantoor', 'Cambridge', 'Valencia', 'Overal', 'Nader te bepalen'],
  },
  pt: {
    yes: [['Lisboa, Portugal', 'PT', false], ['Porto, Portugal', 'PT', false], ['São Paulo, Brasil', 'BR', false], ['Rio de Janeiro, Brasil', 'BR', false], ['Remoto - Brasil', 'BR', true], ['Trabalho remoto, Portugal', 'PT', true], ['Lisboa', 'PT', false], ['Curitiba, Brasil', 'BR', false]],
    no: ['Vários locais', 'Brasil inteiro', 'Zzyzx', 'Sede', 'Cambridge', 'Valencia', 'A definir', 'Qualquer lugar'],
  },
  it: {
    yes: [['Milano, Italia', 'IT', false], ['Roma, Italia', 'IT', false], ['Torino, Italia', 'IT', false], ['Bologna, Italia', 'IT', false], ['Zurigo, Svizzera', 'CH', false], ['Remoto, Italia', 'IT', true], ['Smart working, Italia', 'IT', true], ['Firenze, Italia', 'IT', false]],
    no: ['Più sedi', 'Tutta Italia', 'Zzyzx', 'Sede', 'Cambridge', 'Valencia', 'Da definire', 'Ovunque'],
  },
  pl: {
    yes: [['Warszawa, Polska', 'PL', false], ['Kraków, Polska', 'PL', false], ['Wrocław, Polska', 'PL', false], ['Gdańsk, Polska', 'PL', false], ['Poznań, Polska', 'PL', false], ['Zdalnie, Polska', 'PL', true], ['Praca zdalna, Polska', 'PL', true], ['Łódź, Polska', 'PL', false]],
    no: ['Wiele lokalizacji', 'Cała Polska', 'Zzyzx', 'Siedziba', 'Cambridge', 'Valencia', 'Do ustalenia', 'Dowolna'],
  },
  sv: {
    yes: [['Stockholm, Sverige', 'SE', false], ['Göteborg, Sverige', 'SE', false], ['Malmö, Sverige', 'SE', false], ['Uppsala, Sverige', 'SE', false], ['Distans, Sverige', 'SE', true], ['På distans, Sverige', 'SE', true], ['Hemarbete, Sverige', 'SE', true], ['Lund, Sverige', 'SE', false]],
    no: ['Flera platser', 'Hela Sverige', 'Zzyzx', 'Huvudkontor', 'Cambridge', 'Valencia', 'Ej angivet', 'Var som helst'],
  },
};
