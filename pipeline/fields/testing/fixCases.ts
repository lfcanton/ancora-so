/**
 * The cases of the ONE fix round of row D10b (the Checker's findings D10b-1 to D10b-8), as DATA: every title and location the Checker listed, with its expected result. They are part of the pinned
 * corpus of the behaviour fingerprint. `real` marks a record of the recorded samples (a test proves it is there); the rest is synthetic.
 */
import type { EmploymentType, RemoteRegion, Seniority, WorkMode } from '../types.ts';

export interface FixLocation {
  readonly entry: string;
  readonly city: string | null;
  readonly country: string | null;
  readonly admin?: string | null;
  /** The city must be found in the place index inside that country. */
  readonly id?: true;
  readonly remote?: true;
  readonly regions?: readonly RemoteRegion[];
  /** The ELIGIBILITY countries of the entry (`remoteCountries`). */
  readonly countries?: readonly string[];
  readonly real?: true;
}

/** D10b-1: a subdivision, region or county word is not a city or a country. D10b-2: eligibility only from explicit, consistent evidence. */
export const FIX_LOCATION_CASES: readonly FixLocation[] = [
  // D10b-1 (a) an admin unit alone is never looked up as a city
  { entry: 'Ontario', city: null, country: 'CA', admin: 'ON' },
  { entry: 'Remote (Ontario)', city: null, country: 'CA', admin: 'ON', remote: true, countries: [] },
  { entry: 'Remote - Ontario', city: null, country: 'CA', admin: 'ON', remote: true, countries: [] },
  { entry: 'California', city: null, country: 'US', admin: 'CA' },
  { entry: 'Texas', city: null, country: 'US', admin: 'TX' },
  { entry: 'Bayern', city: null, country: 'DE', admin: 'BY' },
  { entry: 'Nordrhein-Westfalen', city: null, country: 'DE', admin: 'NW' },
  { entry: 'Ontario, Canada', city: null, country: 'CA', admin: 'ON' },
  { entry: 'California, United States', city: null, country: 'US', admin: 'CA' },
  { entry: 'Bayern, Deutschland', city: null, country: 'DE', admin: 'BY' },
  { entry: 'Toronto, Ontario, Canada', city: 'Toronto', country: 'CA', admin: 'ON', id: true },
  { entry: 'Munich, Bayern, Germany', city: 'Munich', country: 'DE', admin: 'BY', id: true },
  { entry: 'Munich, Bayern', city: 'Munich', country: 'DE', admin: 'BY', id: true },
  { entry: 'Buffalo, New York, United States', city: 'Buffalo', country: 'US', admin: 'NY', id: true },
  { entry: 'New York', city: 'New York', country: 'US', id: true },
  { entry: 'Washington', city: 'Washington', country: 'US', id: true },
  { entry: 'Berlin', city: 'Berlin', country: 'DE', id: true },
  { entry: 'Hamburg', city: 'Hamburg', country: 'DE', id: true },
  // D10b-1 (b) a region is not a country
  { entry: 'Calcutta, Bengala', city: 'Calcutta', country: 'IN', id: true },
  { entry: 'Calcutta, Bengal', city: 'Calcutta', country: 'IN', id: true },
  { entry: 'Bengala', city: 'Bengala', country: null },
  // D10b-1 (c) ambiguous country names
  { entry: 'Congo', city: null, country: null },
  { entry: 'Kinshasa, Congo', city: 'Kinshasa', country: 'CD', id: true },
  { entry: 'Brazzaville, Congo', city: 'Brazzaville', country: 'CG', id: true },
  { entry: 'Zzyzx, Congo', city: 'Zzyzx', country: null },
  { entry: 'DR Congo', city: null, country: 'CD' },
  { entry: 'Congo-Kinshasa', city: null, country: 'CD' },
  { entry: 'Democratic Republic of the Congo', city: null, country: 'CD' },
  { entry: 'Republic of the Congo', city: null, country: 'CG' },
  { entry: 'Congo-Brazzaville', city: null, country: 'CG' },
  { entry: 'Kinshasa, DR Congo', city: 'Kinshasa', country: 'CD', id: true },
  { entry: 'Korea', city: null, country: null },
  { entry: 'Seoul, Korea', city: 'Seoul', country: 'KR', id: true },
  { entry: 'Skopje, Macedonia', city: 'Skopje', country: 'MK', id: true },
  { entry: 'Macedonia', city: null, country: null },
  { entry: 'Holland', city: null, country: null },
  { entry: 'Amsterdam, Holland', city: 'Amsterdam', country: 'NL', id: true },
  { entry: 'Georgia', city: null, country: 'GE' },
  { entry: 'Tbilisi, Georgia', city: 'Tbilisi', country: 'GE', id: true },
  { entry: 'Atlanta, Georgia', city: 'Atlanta', country: 'US', admin: 'GA', id: true },
  { entry: 'Ireland', city: null, country: 'IE' },
  { entry: 'Belfast, Northern Ireland', city: 'Belfast', country: 'GB', admin: 'Northern Ireland', id: true },
  { entry: 'Sudan', city: null, country: 'SD' },
  { entry: 'South Sudan', city: null, country: 'SS' },
  { entry: 'Guinea', city: null, country: 'GN' },
  // D10b-1 (d) the accepted residual: a county in a city slot keeps the feed's own text
  { entry: 'Kitsap, WA', city: 'Kitsap', country: 'US', admin: 'WA', real: true },
  // D10b-2 (a) a qualified `Anywhere` is the stated place only
  { entry: 'Anywhere in Europe', city: null, country: null, remote: true, regions: ['europe'] },
  { entry: 'Remote, Worldwide in Europe', city: null, country: null, remote: true, regions: ['europe'] },
  { entry: 'Remote anywhere in Canada', city: null, country: 'CA', remote: true, countries: ['CA'] },
  { entry: 'Remote - Anywhere within the EU', city: null, country: null, remote: true, regions: ['eu'] },
  { entry: 'Remote - Anywhere', city: null, country: null, remote: true, regions: ['worldwide'] },
  { entry: 'Anywhere in the world', city: null, country: null, remote: true, regions: ['worldwide'] },
  { entry: 'Remote - Worldwide', city: null, country: null, remote: true, regions: ['worldwide'] },
  { entry: 'Remote - Global', city: null, country: null, remote: true, regions: ['worldwide'] },
  // D10b-2 (b) a state after Remote keeps admin and the entry's country but allows NO country
  { entry: 'Remote (California)', city: null, country: 'US', admin: 'CA', remote: true, countries: [] },
  { entry: 'Remote (Texas, USA)', city: null, country: 'US', admin: 'TX', remote: true, countries: ['US'] },
  { entry: 'Remote (Bayern)', city: null, country: 'DE', admin: 'BY', remote: true, countries: [] },
  { entry: 'Remote (England)', city: null, country: 'GB', admin: 'England', remote: true, countries: [] },
  // D10b-2 (c) `only` is a qualifier, not a place
  { entry: 'Remote (US only)', city: null, country: 'US', remote: true, countries: ['US'] },
  { entry: 'Remote - US only', city: null, country: 'US', remote: true, countries: ['US'] },
  { entry: 'Remote (EU only)', city: null, country: null, remote: true, regions: ['eu'] },
  { entry: 'Remote - EMEA only', city: null, country: null, remote: true, regions: ['emea'] },
  { entry: 'Remote (Canada only)', city: null, country: 'CA', remote: true, countries: ['CA'] },
  { entry: 'Remote (Nur Deutschland)', city: 'Nur Deutschland', country: null, remote: true },
  // D10b-9 (trivial): a time-zone word only on its own, never a prefix of a place
  { entry: 'West Palm Beach, FL', city: 'West Palm Beach', country: 'US', admin: 'FL', id: true },
  { entry: 'Remote (CET)', city: null, country: null, remote: true },
  { entry: 'Remote - CET +/- 2', city: null, country: null, remote: true },
];

export interface FixWorkModeCase {
  readonly title: string;
  readonly location?: string | null;
  readonly locations?: readonly string[];
  readonly workplace?: string | null;
  readonly mode: WorkMode | null;
  readonly source?: 'structured' | 'title' | 'location';
  /** The rule ids that must be among the fired ones. */
  readonly rules?: readonly string[];
  /** The ELIGIBILITY of the whole posting: regions and countries. */
  readonly regions?: readonly RemoteRegion[];
  readonly countries?: readonly string[];
}

/** D10b-2 (d) and D10b-3. */
export const FIX_WORK_MODE_CASES: readonly FixWorkModeCase[] = [
  // D10b-2 (d): a rejected title or a conflicting entry contributes nothing to eligibility
  { title: 'Product Designer (Hybrid - US)', workplace: 'Remote', location: 'Toronto, ON', mode: 'remote', source: 'structured', rules: ['conflict.title'], regions: [], countries: [] },
  { title: 'Designer (Remote - UK)', workplace: 'Remote', mode: 'remote', source: 'structured', regions: [], countries: [] },
  { title: 'Designer (Remote - UK)', mode: 'remote', source: 'title', regions: [], countries: ['GB'] },
  { title: 'Designer (Remote - EU)', location: 'London (Hybrid)', mode: 'remote', source: 'title', rules: ['conflict.location'], regions: ['eu'], countries: [] },
  { title: 'Designer', workplace: 'Hybrid', locations: ['Remote - EMEA'], mode: 'hybrid', source: 'structured', regions: [], countries: [] },
  { title: 'Designer', workplace: 'Remote', locations: ['Remote (US)', 'London (Hybrid)'], mode: 'remote', source: 'structured', rules: ['conflict.location'], regions: [], countries: ['US'] },
  // D10b-3: two different modes anywhere in one entry or one tail are a conflict
  { title: 'Designer', location: 'London (Remote/On-site)', mode: null },
  { title: 'Designer', location: 'London (Hybrid/On-site)', mode: null },
  { title: 'Designer', location: 'Remote / On-site', mode: null },
  { title: 'Designer', location: 'London (Remote) (On-site)', mode: null },
  { title: 'Designer', locations: ['London (Remote/On-site)', 'Remote'], mode: null, rules: ['conflict.location'] },
  { title: 'Designer', locations: ['Remote', 'Remote (US)'], mode: 'remote', source: 'location' },
  { title: 'Designer', location: 'London (Remote/Homeoffice)', mode: 'remote', source: 'location' },
  { title: 'Designer', location: 'London (Remote/Thuiswerk)', mode: 'remote', source: 'location' },
  { title: 'Designer', location: 'London (Hybrid/Hybride)', mode: 'hybrid', source: 'location' },
  { title: 'Designer', location: 'Berlin (Remoto/Präsenz)', mode: null },
  { title: 'Designer', location: 'Paris (Télétravail/Sur site)', mode: null },
  { title: 'Designer', location: 'Madrid (Híbrido/Presencial)', mode: null },
  { title: 'Product Designer - Remote / On-site', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer - Hybrid / Remote', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer - On-site / Hybrid', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer (Remote/On-site)', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer, Hybrid, Remote', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer (Remote) | On-site', mode: null, rules: ['conflict.title'] },
  { title: 'Produktdesigner (m/w/d) - Remote / Präsenz', mode: null, rules: ['conflict.title'] },
  { title: 'Product Designer - Remote / Homeoffice', mode: 'remote', source: 'title' },
  { title: 'Product Designer - Hybrid / Hybride', mode: 'hybrid', source: 'title' },
  { title: 'Product Designer - Remote - Remote', mode: 'remote', source: 'title' },
  { title: 'Product Designer (Remote/On-site)', workplace: 'Remote', mode: 'remote', source: 'structured', rules: ['conflict.title'] },
];

export type FixTitle = readonly [title: string, level: Seniority | null, real?: 'real'];

/** D10b-4: the people-manager level needs positive evidence. */
export const FIX_MANAGER_CASES: readonly FixTitle[] = [
  // kept: positive evidence
  ['Design Manager', 'manager'],
  ['Design Manager, Systems', 'manager'],
  ['Manager, Design Systems', 'manager'],
  ['UX Research Manager', 'manager'],
  ['Engineering Manager', 'manager'],
  ['Senior Design Manager', 'manager'],
  ['Web Design Manager', 'manager', 'real'],
  ['Manager, Software Engineering - AI Platform', 'manager', 'real'],
  ['People Manager', 'manager'],
  ['Team Manager', 'manager'],
  ['Group Manager', 'manager'],
  ['Manager of Managers', 'manager'],
  ['Manager of Engineering', 'manager'],
  ['Product Design Manager', 'manager'],
  ['Associate Design Manager', 'manager'],
  ['Software Engineer, Tech Lead Manager, Card Platform', 'manager', 'real'],
  ['Tech Lead Manager', 'manager'],
  // no evidence: no level and no track
  ['Software Engineer - Mission Manager', null, 'real'],
  ['Customer Activation Manager', null],
  ['Revenue Accounting Manager', null, 'real'],
  ['Project Portfolio Manager', null],
  ['Stage Manager', null],
  ['Junior manager Audit', null, 'real'],
  ['Manager, Enterprise Sales', null, 'real'],
  ['Manager, Creative Operations', null, 'real'],
  ['Manager, Designer Advocates - Figma Weave (New York, United States)', null, 'real'],
  ['Manager, Procurement Product Activation', null, 'real'],
  ['Manager, Account Executive | Enterprise', null, 'real'],
  ['Manager Audit', null, 'real'],
  ['Manager', null],
  ['Manager - Design', null],
  ['Manager (Design)', null],
  ['Manager, London', null],
  ['Design (Manager)', null],
  ['Design Program Manager', null],
  ['Design Operations Manager', null],
  ['Program Manager', null],
  ['Product Manager', null],
  ['Account Manager', null],
  ['Community Manager', null],
  ['Delivery Manager', null],
  ['Operations Manager', null],
  ['Social Media Manager', null],
  // a rank adjective that modifies an unverified manager head is no level
  ['Senior Manager', null],
  ['Senior Manager (London)', null],
  ['Senior Manager, Customer Experience Strategy & Operations', null, 'real'],
  ['Senior Manager, Corporate Accounting', null, 'real'],
  ['International Accounting Senior Manager', null, 'real'],
  ['Senior Customer Activation Manager | Scaled', null, 'real'],
  ['Junior Manager', null],
  // a rank adjective that modifies a KNOWN non-people head is still a level
  ['Senior Program Manager', 'senior'],
  ['Senior Customer Success Manager (Seoul, South Korea)', 'senior', 'real'],
  ['Senior Technical Program Manager', 'senior', 'real'],
  ['Senior Strategic Events Manager', 'senior', 'real'],
  // a discipline only counts as the WHOLE next segment after a comma
  ['Senior Manager, Design', 'manager'],
  ['Senior Manager - Design', null],
  ['Senior Manager | Design', null],
  ['Senior Manager (Design Systems)', null],
  ['Senior Manager, Design (London)', 'manager'],
];

/** D10b-5: rank words need a head position and a role noun. */
export const FIX_RANK_CASES: readonly FixTitle[] = [
  ['Staff Registered Nurse', null],
  ['Head Cook', null],
  ['Staff Accountant', null],
  ['Staff Writer', null],
  ['Principal Staff', null],
  ['Principal Staff Engineer', null],
  ['Principal Investigator', null],
  ['Chief of Staff', null],
  ['Chief of Staff to the CTO', null],
  ['Chief of Staff to the CEO', null],
  ['Chief of Design', null],
  ['Assistant to the CTO', null],
  ['Técnico de Farmacia - Oficina Principal', null],
  ['Assistant administratif — site principal', null],
  ['Responsable sede principale', null],
  ['Diseñador Principal', null],
  ['Principal Diseñador', null],
  ['Product Designer, Staff', null],
  ['Design Head', null],
  ['Staff Product Designer', 'staff'],
  ['Principal Product Designer', 'principal'],
  ['Staff Engineer', 'staff'],
  ['Principal Engineer', 'principal'],
  ['Head of Design', 'head'],
  ['Head of Brand', 'head', 'real'],
  ['Head Designer', 'head'],
  ['Senior Staff Engineer', 'staff'],
  ['Staff Motion Designer, Growth', 'staff', 'real'],
  ['Staff Web Designer', 'staff', 'real'],
  ['Principal Product Designer, Design Systems Lead', 'principal', 'real'],
  ['Chief Compliance Officer, Ramp Advisory LLC', 'director_plus', 'real'],
  ['Chief Design Officer', 'director_plus'],
  ['Chief Executive Officer', 'director_plus'],
  ['CTO', 'director_plus'],
  ['CEO, Acme', 'director_plus'],
];

/** D10b-6: a numeral is a level only after the role phrase. */
export const FIX_NUMERAL_CASES: readonly FixTitle[] = [
  ['Research Associate - Study II', null],
  ['Site Engineer - Block II', null],
  ['Designer - Project Phoenix II', null],
  ['Level II Support', null],
  ['Support Engineer Level II', null],
  ['Product Designer, Project Phoenix II', null],
  ['Product Designer (Phase II)', null],
  ['Phase II', null],
  ['Research Associate - Lab Engineer II', null],
  ['Site Lead, Station Engineer III', null],
  ['Marketing (Product Designer II)', null],
  ['Product Designer I', null],
  ['Product Designer IV', null],
  ['Product Designer II', 'mid'],
  ['Product Designer III', 'senior'],
  ['Product Designer II - Growth', 'mid'],
  ['Product Designer II (Remote)', 'mid'],
  ['UX Researcher II', 'mid'],
  ['Software Engineer III', 'senior'],
  ['Engineer II', 'mid'],
  ['Design Manager II', 'manager'],
];

export interface FixInternship {
  readonly title: string;
  readonly employment: EmploymentType | null;
  readonly level: Seniority | null;
  readonly raw?: string | null;
  /** The type the posting ends with when the structured value is given. */
  readonly expected?: EmploymentType | null;
  readonly real?: true;
}

/** D10b-7 and D10b-8: internship forms by kind, the shared table, and the Dutch compounds. */
export const FIX_INTERNSHIP_CASES: readonly FixInternship[] = [
  // D10b-7
  { title: 'Technician - Sound Stage', employment: null, level: null },
  { title: 'Stage Manager', employment: null, level: null },
  { title: 'Stage Designer', employment: null, level: null },
  { title: 'Stage UX Designer', employment: null, level: null },
  { title: 'Stage - Marketing', employment: 'internship', level: 'junior' },
  { title: 'Marketing (Stage)', employment: 'internship', level: 'junior' },
  { title: 'Stage', employment: 'internship', level: 'junior' },
  { title: 'Stagiaire UX (H/F)', employment: 'internship', level: 'junior' },
  { title: 'Analista de Buenas Prácticas de Manufactura', employment: null, level: null },
  { title: 'Mejores Prácticas de Diseño', employment: null, level: null },
  { title: 'Responsable de Prácticas de Calidad', employment: null, level: null },
  { title: 'Prácticas de Diseño UX', employment: 'internship', level: 'junior' },
  { title: 'En prácticas - Marketing', employment: 'internship', level: 'junior' },
  { title: 'Prácticas profesionales', employment: 'internship', level: 'junior' },
  { title: 'Estágio em Design', employment: 'internship', level: 'junior' },
  { title: 'Internship Coordinator', employment: null, level: null },
  { title: 'International Designer', employment: null, level: null },
  // D10b-8: the Dutch forms, from the title, and the structured value still wins
  { title: 'Meewerkstage bedrijfsadvies', employment: 'internship', level: 'junior', real: true },
  { title: 'Meewerkstage bedrijfsadvies', raw: 'internship', employment: 'internship', level: 'junior', expected: 'internship', real: true },
  { title: 'Meewerkstage bedrijfsadvies', raw: 'fulltime', employment: 'internship', level: 'junior', expected: 'full_time' },
  { title: 'Afstudeerstage Fiscaal', employment: 'internship', level: 'junior', real: true },
  { title: 'Afstudeeropdracht UX', employment: 'internship', level: 'junior' },
  { title: 'Snuffelstage', employment: 'internship', level: 'junior' },
  { title: 'Stagiair UX', employment: 'internship', level: 'junior' },
  { title: 'Stagiaire UX', employment: 'internship', level: 'junior' },
  { title: 'Stagair marketing', employment: 'internship', level: 'junior' },
  { title: 'Traineeship finance Agri & Food', employment: 'internship', level: 'junior', real: true },
  { title: 'Trainee', employment: 'internship', level: 'junior' },
  { title: 'Werkstudent Audit', employment: 'internship', level: 'junior', real: true },
  { title: 'Werkstudent', employment: 'internship', level: 'junior' },
];
