/**
 * Tables of cases for the classifier tests (row D10a): per language, traps, precedence, department and team.
 * DATA only. A case marked `real` is a title taken word for word from the recorded samples under
 * `docs/briefs/row-d*-samples/` (a test checks that it is there); every other case is `synthetic`:
 * written by the Pipeline builder to look like a real title, NOT observed in a feed.
 */
import type { Language, RoleDecision } from '../types.ts';

export interface TitleCase {
  readonly title: string;
  /** In a recorded sample. Omitted means synthetic. */
  readonly real?: true;
}
export interface InCase extends TitleCase {
  readonly role: string;
}
export interface LanguageCases {
  readonly language: Exclude<Language, 'xx'>;
  readonly in: readonly InCase[];
  readonly out: readonly TitleCase[];
  readonly uncertain: readonly TitleCase[];
}

export const LANGUAGE_CASES: readonly LanguageCases[] = [
  {
    language: 'en',
    in: [
      { title: 'Product Designer, Core Experience', role: 'product', real: true },
      { title: 'Director, Product Design - AI & Context', role: 'product', real: true },
      { title: 'Principal Product Designer, Design Systems Lead', role: 'systems', real: true },
      { title: 'Senior UX Designer', role: 'uxui' },
      { title: 'UX/UI Designer (m/f/d)', role: 'uxui' },
      { title: 'Staff UX Researcher', role: 'research' },
      { title: 'Content Designer', role: 'content' },
      { title: 'Service Designer', role: 'service' },
      { title: 'Interaction Designer', role: 'interaction' },
      { title: 'Design Ops Manager', role: 'ops' },
    ],
    out: [
      { title: 'Account Executive, Enterprise', real: true },
      { title: 'Senior Brand Designer, Product Launches', real: true },
      { title: 'Staff Motion Designer, Growth', real: true },
      { title: 'Software Engineer - AI Product', real: true },
      { title: 'Technical Writer', real: true },
      { title: 'Lead Recruiter | Design', real: true },
      { title: 'Product Marketing Manager, Expressive Design', real: true },
      { title: 'Graphic Designer' },
      { title: 'Industrial Designer' },
      { title: 'Interior Designer' },
    ],
    uncertain: [{ title: 'Senior Web Designer, Growth', real: true }, { title: 'Designer' }, { title: 'Design Lead' }, { title: 'Creative Director - Campaigns', real: true }],
  },
  {
    language: 'es',
    in: [
      { title: 'Diseñador de producto digital', role: 'product' },
      { title: 'Diseñadora UX/UI', role: 'uxui' },
      { title: 'Diseñador de interfaces', role: 'uxui' },
      { title: 'Investigadora UX', role: 'research' },
      { title: 'Diseñador de interacción', role: 'interaction' },
      { title: 'Diseñadora de contenidos', role: 'content' },
      { title: 'Especialista en sistemas de diseño', role: 'systems' },
      { title: 'Diseñador de servicios', role: 'service' },
    ],
    out: [
      { title: 'Ingeniero de software' },
      { title: 'Diseñador gráfico' },
      { title: 'Diseñadora de interiores' },
      { title: 'Ejecutivo de ventas' },
      { title: 'Responsable de marketing' },
      { title: 'Contable' },
      { title: 'Diseñador industrial' },
      { title: 'Reclutadora IT' },
    ],
    uncertain: [{ title: 'Diseñador' }, { title: 'Responsable de diseño' }, { title: 'Creativo senior' }, { title: 'Diseñador de producto' }],
  },
  {
    language: 'de',
    in: [
      { title: 'Produktdesigner UX (m/w/d)', role: 'product' },
      { title: 'UX/UI Produktdesigner*in', role: 'uxui' },
      { title: 'UX-Designerin', role: 'uxui' },
      { title: 'UI/UX Designer:in (m/w/d)', role: 'uxui' },
      { title: 'UX Researcher (m/w/d)', role: 'research' },
      { title: 'Content Designer:in', role: 'content' },
      { title: 'Service Designer*in', role: 'service' },
      { title: 'Interaktionsdesigner (m/w/d)', role: 'interaction' },
      { title: 'Design Systems Lead (w/m/d)', role: 'systems' },
    ],
    out: [
      { title: 'Content Redakteur*in & Social Media Manager*in', real: true },
      { title: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)', real: true },
      { title: 'Softwareentwickler (m/w/d)' },
      { title: 'Grafikdesigner (m/w/d)' },
      { title: 'Mediengestalter Digital und Print' },
      { title: 'Vertriebsmitarbeiter (m/w/d)' },
      { title: 'Industriedesigner' },
      { title: 'Buchhalter (m/w/d)' },
    ],
    uncertain: [{ title: 'Gestalter (m/w/d)' }, { title: 'Designerin' }, { title: 'Webdesigner (m/w/d)' }, { title: 'Produktdesigner (m/w/d)' }, { title: 'Senior Produktdesigner*in' }],
  },
  {
    language: 'fr',
    in: [
      { title: 'Designer produit digital (H/F)', role: 'product' },
      { title: 'Concepteur produit numérique', role: 'product' },
      { title: 'Concepteur UX', role: 'uxui' },
      { title: 'Designer UX/UI (H/F)', role: 'uxui' },
      { title: "Concepteur d'interface", role: 'uxui' },
      { title: 'Chercheuse UX', role: 'research' },
      { title: 'Rédactrice UX', role: 'content' },
      { title: 'Concepteur de service', role: 'service' },
      { title: 'Responsable Design System', role: 'systems' },
    ],
    out: [
      { title: 'Ingénieur logiciel (H/F)' },
      { title: 'Graphiste' },
      { title: 'Responsable marketing (H/F)' },
      { title: 'Comptable' },
      { title: 'Designer industriel' },
      { title: "Designer d'intérieur" },
      { title: 'Chargé de recrutement' },
      { title: 'Commercial B2B' },
    ],
    uncertain: [{ title: 'Designeuse' }, { title: 'Directeur Créatif' }, { title: 'Chercheur' }, { title: 'Designer produit (H/F)' }, { title: 'Concepteur produit' }],
  },
  {
    language: 'nl',
    in: [
      { title: 'UX-ontwerper', role: 'uxui' },
      { title: 'UI/UX ontwerper (m/v)', role: 'uxui' },
      { title: 'Interactieontwerper', role: 'interaction' },
      { title: 'Gebruikersonderzoeker', role: 'research' },
      { title: 'UX researcher', role: 'research' },
      { title: 'Content ontwerper', role: 'content' },
      { title: 'Serviceontwerper', role: 'service' },
      { title: 'Digitale productontwerper', role: 'product' },
      { title: 'Product designer', role: 'product' },
      { title: 'Design systemen specialist', role: 'systems' },
    ],
    out: [
      { title: 'Adviseur accountancy Agri & Food', real: true },
      { title: 'Assistent accountant Agri & Food', real: true },
      { title: 'Business controller', real: true },
      { title: 'Werkstudent Audit', real: true },
      { title: 'Software ontwikkelaar' },
      { title: 'Grafisch ontwerper' },
      { title: 'Verkoopmedewerker' },
      { title: 'Interieurontwerper' },
    ],
    uncertain: [{ title: 'Ontwerper' }, { title: 'Productontwerper' }, { title: 'Vormgever' }],
  },
  {
    language: 'pt',
    in: [
      { title: 'Designer de Produto Digital', role: 'product' },
      { title: 'Designer UX/UI', role: 'uxui' },
      { title: 'UX Designer Sênior', role: 'uxui' },
      { title: 'Pesquisador UX', role: 'research' },
      { title: 'Designer de interação', role: 'interaction' },
      { title: 'Designer de conteúdo', role: 'content' },
      { title: 'Designer de serviços', role: 'service' },
      { title: 'Redatora UX', role: 'content' },
    ],
    out: [
      { title: 'Engenheiro de software' },
      { title: 'Designer gráfico' },
      { title: 'Gerente Comercial' },
      { title: 'Analista de marketing' },
      { title: 'Contabilista' },
      { title: 'Designer de interiores' },
      { title: 'Designer de moda' },
      { title: 'Recrutadora' },
    ],
    uncertain: [{ title: 'Pesquisador' }, { title: 'Diretora Criativa' }, { title: 'Designer' }, { title: 'Designer de Produto' }],
  },
  {
    language: 'it',
    in: [
      { title: 'Designer di prodotto digitale', role: 'product' },
      { title: 'Progettista UX', role: 'uxui' },
      { title: 'UX/UI Designer', role: 'uxui' },
      { title: 'Progettista di interfacce', role: 'uxui' },
      { title: 'Ricercatore UX', role: 'research' },
      { title: 'Designer di interazione', role: 'interaction' },
      { title: 'Designer di contenuti', role: 'content' },
      { title: 'Designer di servizi', role: 'service' },
    ],
    out: [
      { title: 'Ingegnere software' },
      { title: 'Grafico pubblicitario' },
      { title: 'Responsabile vendite' },
      { title: 'Contabile' },
      { title: 'Designer di interni' },
      { title: 'Designer industriale' },
      { title: 'Recruiter IT' },
      { title: 'Brand Manager' },
    ],
    uncertain: [{ title: 'Progettista' }, { title: 'Ricercatrice' }, { title: 'Direttore Creativo' }, { title: 'Designer di prodotto' }],
  },
  {
    language: 'pl',
    in: [
      { title: 'Projektant produktów cyfrowych', role: 'product' },
      { title: 'Projektant UX/UI', role: 'uxui' },
      { title: 'Projektantka interfejsów', role: 'uxui' },
      { title: 'Badacz UX', role: 'research' },
      { title: 'Badaczka użytkowników', role: 'research' },
      { title: 'Projektant interakcji', role: 'interaction' },
      { title: 'Projektant treści', role: 'content' },
      { title: 'Projektant usług', role: 'service' },
    ],
    out: [
      { title: 'Programista Java' },
      { title: 'Grafik komputerowy' },
      { title: 'Specjalista ds. sprzedaży' },
      { title: 'Księgowa' },
      { title: 'Projektant wnętrz' },
      { title: 'Projektant mody' },
      { title: 'Rekruter IT' },
      { title: 'Inżynier oprogramowania' },
    ],
    uncertain: [{ title: 'Projektant' }, { title: 'Dyrektor kreatywny' }, { title: 'Badacz' }, { title: 'Projektant produktu' }],
  },
  {
    language: 'sv',
    in: [
      { title: 'Produktdesigner UX', role: 'product' },
      { title: 'UX-designer', role: 'uxui' },
      { title: 'UI/UX designer', role: 'uxui' },
      { title: 'UX-forskare', role: 'research' },
      { title: 'Användarforskare', role: 'research' },
      { title: 'Interaktionsdesigner', role: 'interaction' },
      { title: 'Innehållsdesigner', role: 'content' },
      { title: 'Tjänstedesigner', role: 'service' },
    ],
    out: [
      { title: 'Systemutvecklare' },
      { title: 'Grafisk formgivare' },
      { title: 'Säljare' },
      { title: 'Ekonomiassistent' },
      { title: 'Industridesigner' },
      { title: 'Inredningsarkitekt' },
      { title: 'Rekryterare' },
      { title: 'Marknadsförare' },
    ],
    uncertain: [{ title: 'Formgivare' }, { title: 'Forskare' }, { title: 'Kreativ chef' }, { title: 'Produktdesigner' }],
  },
];

/** Titles in a language the tables do not cover, containing a design stem: `uncertain`, never `in_scope`. */
export const OTHER_LANGUAGE_CASES: readonly TitleCase[] = [
  { title: 'Дизайнер интерфейсов' },
  { title: 'UIデザイナー' },
  { title: '产品设计师' },
  { title: 'UX 디자이너' },
  { title: 'Ürün Tasarımcısı' },
  { title: 'UX-suunnittelija' },
  { title: 'Webdesigner' },
  // D10a-8: Serbo-Croatian and Greek design stems are `uncertain`, never dropped.
  { title: 'Dizajner' },
  { title: 'Dizajner korisničkog iskustva' },
  { title: 'Dizajner proizvoda' },
  { title: 'Σχεδιασμός εμπειρίας χρήστη' },
  { title: 'Σχεδιαστής' },
  { title: 'Σχεδιάστρια UX' },
];

export interface TrapCase {
  readonly title: string;
  readonly decision: RoleDecision;
  readonly role?: string;
  readonly why: string;
}

/** Substring traps and the include-versus-exclude precedence, with the result each must give (decision 3). */
export const TRAP_CASES: readonly TrapCase[] = [
  { title: 'Research Scientist', decision: 'out_of_scope', why: '`research` inside Research Scientist' },
  { title: 'Research Engineer, Benchmarks & Evaluation', decision: 'out_of_scope', why: '`research` next to an engineer', },
  { title: 'Designated Driver', decision: 'out_of_scope', why: '`design` inside Designated' },
  { title: 'Designing Better Futures Lead', decision: 'out_of_scope', why: '`design` inside Designing' },
  { title: 'Luxembourg Office Manager', decision: 'out_of_scope', why: '`ux` inside Luxembourg' },
  { title: 'Hops Brewer', decision: 'out_of_scope', why: '`ops` inside Hops' },
  { title: 'Content Marketing Manager', decision: 'out_of_scope', why: '`content` inside Content Marketing' },
  { title: 'Operations Research Analyst', decision: 'out_of_scope', why: 'research that is not user research' },
  { title: 'Market Research Analyst', decision: 'out_of_scope', why: 'research that is not user research' },
  { title: 'Product Design Engineer', decision: 'uncertain', why: '`product design` inside Product Design Engineer: include and exclude both fire' },
  { title: 'Product Manager, Design Systems', decision: 'out_of_scope', role: undefined, why: 'precedence p-product-management' },
  { title: 'Director, Product Management - Design Systems', decision: 'out_of_scope', why: 'precedence p-product-management (real title)' },
  { title: 'Technical Recruiter, Product Design', decision: 'out_of_scope', why: 'precedence p-recruiting' },
  { title: 'Senior Design Systems Engineer', decision: 'uncertain', why: 'precedence p-engineering-systems: engineer + design systems stays uncertain (real title)' },
  { title: 'Engineer, Design Systems', decision: 'uncertain', why: 'precedence p-engineering-systems' },
  { title: 'Manager, Software Engineering - AI Design Systems', decision: 'uncertain', why: 'precedence p-engineering-systems (real title)' },
  { title: 'Product Designer, Brand', decision: 'uncertain', why: 'include (product) + soft exclude (brand): default uncertain' },
  { title: 'Brand & UX Designer', decision: 'uncertain', why: 'include (uxui) + soft exclude (brand): default uncertain' },
  { title: 'Brand Designer', decision: 'out_of_scope', why: 'a bare designer is ambiguous only: the exclude decides' },
  { title: 'Product Designer, Design Systems', decision: 'in_scope', role: 'systems', why: 'a specific role beats a generic one' },
  { title: 'UX Researcher and Content Designer', decision: 'uncertain', why: 'two unrelated specific roles' },
  { title: 'Service Designer, Design Ops', decision: 'uncertain', why: 'two unrelated specific roles' },
  { title: 'UX/UI Designer & Interaction Designer', decision: 'in_scope', role: 'interaction', why: 'two generic roles: priority order' },
  { title: 'Product Designer / UX Designer', decision: 'in_scope', role: 'uxui', why: 'two generic roles: priority order' },
  { title: 'Director, Product Design - Systems & Infrastructure', decision: 'in_scope', role: 'product', why: 'a spaced dash separates parts: `design` and `systems` do not join (real title)' },
  { title: 'Researcher, Figma Design', decision: 'uncertain', why: 'bare researcher and bare design (real title)' },
  { title: 'Applied Data Researcher', decision: 'out_of_scope', why: 'a data researcher is not a user researcher (real title)' },
  { title: 'Designer Advocate (Berlin, Germany)', decision: 'out_of_scope', why: 'a developer-relations role (real title)' },
  { title: 'UX Engineer', decision: 'out_of_scope', why: 'engineer excluded; arguable (a UX/front-end hybrid)' },
  { title: 'UI and UI Specialist', decision: 'uncertain', why: 'the acronym rule needs two different sides (D10a-1)' },
  { title: 'UX & UX Lead', decision: 'uncertain', why: 'the acronym rule needs two different sides (D10a-1)' },
  { title: 'UX Analyst', decision: 'uncertain', why: 'a bare analyst is not excluded: UX Analyst stays a rules-ambiguous title' },
  { title: 'Usability Tester', decision: 'in_scope', role: 'research', why: 'tester is not excluded next to usability' },
  { title: 'Information Architect', decision: 'uncertain', why: 'bare information architect is ambiguous (D10a-1)' },
  { title: 'Information Architect, UX', decision: 'in_scope', role: 'uxui', why: 'information architect with ux is an include (loose)' },
  { title: 'Designer grafik', decision: 'out_of_scope', why: 'graphic stays excluded next to a design stem (D10a-8)' },
  { title: 'Product Designer, Physical Therapy App', decision: 'in_scope', role: 'product', why: '`physical` before a health word is not physical evidence (D10a-2)' },
  { title: 'Product Designer, Design System Components', decision: 'in_scope', role: 'systems', why: 'a UI component is not a physical one (D10a-2)' },
  { title: 'Product Designer, Internal Tooling', decision: 'in_scope', role: 'product', why: 'internal tooling is software (D10a-2)' },
];

export interface ContextCase {
  readonly title: string;
  readonly department: string | null;
  readonly team: string | null;
  readonly decision: RoleDecision;
  readonly role?: string;
  readonly why: string;
}

/** Department and team table (decision 4). */
const BASE_CONTEXT_CASES: readonly ContextCase[] = [
  { title: 'Designer', department: 'Design Systems', team: null, decision: 'in_scope', role: 'systems', why: 'bare designer + one role' },
  { title: 'Senior Designer', department: 'Product Design', team: null, decision: 'in_scope', role: 'product', why: 'bare designer + one role' },
  { title: 'Designer', department: null, team: 'UX Research', decision: 'in_scope', role: 'research', why: 'the team names the role' },
  { title: 'Designer II', department: 'Service Design', team: null, decision: 'in_scope', role: 'service', why: 'level words ignored' },
  { title: 'Lead Designer (m/f/d)', department: 'Content Design', team: null, decision: 'in_scope', role: 'content', why: 'markers ignored' },
  { title: 'Designer', department: 'Design', team: 'Design Systems', decision: 'in_scope', role: 'systems', why: 'a generic department beside a team naming one role' },
  { title: 'Gestalter (m/w/d)', department: 'Designsysteme', team: null, decision: 'in_scope', role: 'systems', why: 'other language' },
  { title: 'Gestalter (m/w/d)', department: 'Produktdesign', team: null, decision: 'uncertain', why: 'a plain product-design phrase of another language is ambiguous, it names no role (R3)' },
  { title: 'Designer', department: 'Design', team: null, decision: 'uncertain', why: 'Design alone names no role' },
  { title: 'Designer', department: 'Creative', team: null, decision: 'uncertain', why: 'Creative alone names no role' },
  { title: 'Designer', department: 'Marketing', team: null, decision: 'uncertain', why: 'Marketing alone names no role' },
  { title: 'Designer', department: 'Brand', team: null, decision: 'uncertain', why: 'Brand alone names no role' },
  { title: 'Designer', department: 'Design Systems', team: 'UX Research', decision: 'uncertain', why: 'two roles: not exactly one' },
  { title: 'Designer', department: 'Product Design Engineering', team: null, decision: 'uncertain', why: 'an exclude term in the department blocks the raise' },
  { title: 'Designer', department: 'Marketing', team: 'Design Systems', decision: 'uncertain', why: 'an exclude term in the other field blocks the raise' },
  { title: 'Design Lead', department: 'Product Design', team: null, decision: 'uncertain', why: 'not Designer-like' },
  { title: 'Web Designer', department: 'Product Design', team: null, decision: 'uncertain', why: 'not a bare designer' },
  { title: 'Brand Designer', department: 'Product Design', team: null, decision: 'out_of_scope', why: 'the department never overrides an exclude term in the title' },
  { title: 'Graphic Designer', department: 'Design Systems', team: null, decision: 'out_of_scope', why: 'the department never overrides an exclude term in the title' },
  { title: 'Product Designer', department: 'Design Systems', team: null, decision: 'in_scope', role: 'product', why: 'the title names a role: the department is not read' },
  { title: 'Account Executive', department: 'Product Design', team: null, decision: 'out_of_scope', why: 'no design signal in the title' },
  { title: 'Designer', department: 'x'.repeat(2000), team: null, decision: 'uncertain', why: 'an over-long department is ignored' },
];

export interface NormalisationCase {
  readonly raw: string;
  readonly normalised: string;
}

/** Normalisation cases (decision 3). The classifier never changes the stored title: this is the matching form only. */
export const NORMALISATION_CASES: readonly NormalisationCase[] = [
  { raw: 'Senior Product Designer (m/w/d)', normalised: 'product designer' },
  { raw: 'Product Designer (f/m/x)', normalised: 'product designer' },
  { raw: 'Product Designer [m/f/d]', normalised: 'product designer' },
  { raw: 'Product Designer (w/m/divers)', normalised: 'product designer' },
  { raw: 'Concepteur UX H/F', normalised: 'concepteur ux' },
  { raw: 'Produktdesigner*in', normalised: 'produktdesigner' },
  { raw: 'Produktdesigner:in', normalised: 'produktdesigner' },
  { raw: 'Designer/in', normalised: 'designer' },
  { raw: 'Designer_in', normalised: 'designer' },
  { raw: 'Designer(in)', normalised: 'designer' },
  { raw: 'Designer*innen', normalised: 'designer' },
  { raw: 'Designer (all genders)', normalised: 'designer' },
  { raw: 'Designer (Remote)', normalised: 'designer' },
  { raw: 'Designer (Hybrid, Berlin)', normalised: 'designer berlin' },
  { raw: 'Designer (80-100%)', normalised: 'designer' },
  { raw: 'Designer (UX/UI)', normalised: 'designer (ux/ui)' },
  { raw: 'PRODUCT DESIGNER', normalised: 'product designer' },
  { raw: 'ＵＸ　Ｄｅｓｉｇｎｅｒ', normalised: 'ux designer' },
  { raw: 'Diseñador de Producto', normalised: 'disenador de producto' },
  { raw: 'Ünïcode Désigner', normalised: 'unicode designer' },
  { raw: 'Strasse Straße', normalised: 'strasse strasse' },
  { raw: 'Lead Designer', normalised: 'designer' },
  { raw: 'Head of Design', normalised: 'design' },
  { raw: 'Principal Staff Designer II', normalised: 'designer' },
  { raw: 'Responsable Design', normalised: 'design' },
  { raw: 'UX-Designer', normalised: 'ux designer' },
  { raw: 'Diseñador/a de producto', normalised: 'disenador de producto' },
  { raw: 'Diseñador(a) UX', normalised: 'disenador ux' },
  { raw: 'Investigador/ra UX', normalised: 'investigador ux' },
  { raw: 'Product Designer - Berlin', normalised: 'product designer | berlin' },
  { raw: 'Product Design – Systems', normalised: 'product design | systems' },
  { raw: "Concepteur d’interface", normalised: "concepteur d'interface" },
  { raw: 'デザイナー', normalised: 'デザイナー' },
  { raw: 'Дизайнер', normalised: 'дизайнер' },
  { raw: '  Product   Designer  ', normalised: 'product designer' },
  // D10a-3: a work-mode group keeps its other words; only the work-mode tokens and the separators next to them go.
  { raw: 'Product Designer (Remote - Industrial Equipment)', normalised: 'product designer industrial equipment' },
  { raw: 'Product Designer (Onsite, Industrial Equipment)', normalised: 'product designer industrial equipment' },
  { raw: 'Product Design (Remote, Mechanical Engineering)', normalised: 'product design mechanical engineering' },
  { raw: 'Engineer (Remote, Design Systems)', normalised: 'engineer design systems' },
  { raw: 'Designer (Design Systems, Remote)', normalised: 'designer design systems' },
  { raw: 'Designer (UX / Remote / UI)', normalised: 'designer ux ui' },
  { raw: 'Designer [Hybrid | On-site]', normalised: 'designer' },
  { raw: 'Designer (Home Office)', normalised: 'designer' },
  { raw: 'Designer (Telecommute, Berlin)', normalised: 'designer berlin' },
  { raw: 'Designer (Remote/Homeoffice)', normalised: 'designer' },
  { raw: 'Designer (Part-time 80%, UX)', normalised: 'designer ux' },
  { raw: 'Designer (Remoteville)', normalised: 'designer (remoteville)' },
  { raw: 'Designer (Hybridge, Berlin)', normalised: 'designer (hybridge, berlin)' },
  { raw: 'Designer (Tel Aviv, Israel)', normalised: 'designer (tel aviv, israel)' },
  { raw: 'a  /  b', normalised: 'a/b' },
  { raw: 'UX /  UI \t/\n Designer', normalised: 'ux/ui/designer' },
  { raw: 'Σχεδιασμός εμπειρίας χρήστη', normalised: 'σχεδιασμοσ εμπειριασ χρηστη' },
  { raw: '', normalised: '' },
  { raw: '(m/w/d)', normalised: '' },
  { raw: 'Senior Lead', normalised: '' },
];

/** D10a findings: titles the Checker reproduced as visible. Each must be `uncertain` or `out_of_scope` now, never `in_scope`. The decision is pinned exactly. */
export interface CheckerCase {
  readonly finding: string;
  readonly title: string;
  readonly department?: string | null;
  readonly team?: string | null;
  readonly decision: RoleDecision;
  readonly role?: string;
}

const NOT_VISIBLE = (finding: string, titles: readonly string[], decision: RoleDecision = 'uncertain'): CheckerCase[] => titles.map((title) => ({ finding, title, decision }));

const CHECKER_CASES_FIX1: readonly CheckerCase[] = [
  ...NOT_VISIBLE('D10a-1 software', ['Frontend Dev - Design Systems', 'Senior Full Stack SWE, Design Systems', 'Design Systems SDE', 'Frontend SWE (UX/UI)', 'מהנדס UX/UI']),
  ...NOT_VISIBLE('D10a-1 qa and analysts', ['BI Analyst - UX/UI', 'Business Intelligence Analyst, Design Systems', 'QA Tester, UX/UI', 'Quality Assurance Specialist, UX/UI', 'Test Automation Specialist — UX/UI', 'Technicien qualité UX/UI']),
  ...NOT_VISIBLE('D10a-1 people and assistants', [
    'Talent Partner, Product Design',
    'Talent Scout — Product Design',
    'People Operations Coordinator, Product Design',
    'Executive Assistant to the Head of Product Design',
    "Product Designer's Assistant",
    'Assistant to the Product Designer',
    'Product Design Team Coordinator',
  ]),
  ...NOT_VISIBLE('D10a-1 customer-facing', ['Customer Onboarding Manager — Design Systems', 'Customer Service Manager, Service Design']),
  ...NOT_VISIBLE('D10a-1 education', ['UX/UI Course Instructor', 'UX/UI Professor', 'UX/UI Trainer', 'Design Systems Lecturer', 'UX Design Teacher', 'Product Design Workshop Facilitator']),
  ...NOT_VISIBLE('D10a-1 study subjects', ['UX Research Participant', 'UX Research Medical Doctor']),
  ...NOT_VISIBLE('D10a-1 acronym and architect', ['UI and UI Specialist', 'Information Architect']),
  ...NOT_VISIBLE('D10a-1 records', ['Information Architect – Records Management'], 'out_of_scope'),
  ...NOT_VISIBLE('D10a-2 physical evidence', [
    'Physical Product Designer – Kitchen Appliances',
    'Product Design Specialist - Hydraulic Assemblies',
    'Designer de Produto - Componentes Pneumáticos',
    'Concepteur de produits - Serrurerie',
    'Progettista di prodotto - Valvole',
    'Diseñador de producto - Mecanizado CNC',
    'Projektant produktu - Spawanie',
    'Produktdesigner - Vorrichtungsbau',
    'Produktdesigner - Belysningsarmaturer',
  ]),
  ...NOT_VISIBLE('D10a-3 work-mode group', ['Product Design (Remote, Mechanical Engineering)', 'Product Designer (Remote - Industrial Equipment)', 'Product Designer (Onsite, Industrial Equipment)', 'Engineer (Remote, Design Systems)']),
  { finding: 'D10a-3 work-mode group', title: 'Designer (Remote - Mechanical Engineering)', department: 'Product Design', decision: 'out_of_scope' },
  { finding: 'D10a-3 work-mode group', title: 'Designer (Remoteville, Mechanical Engineering)', department: 'Product Design', decision: 'out_of_scope' },
  { finding: 'D10a-3 work-mode group', title: 'Designer (Remote)', department: 'Product Design', decision: 'in_scope', role: 'product' },
  { finding: 'D10a-3 work-mode group', title: 'Product Designer (Remoteville)', decision: 'in_scope', role: 'product' },
  { finding: 'D10a-4 context', title: 'Designer', department: 'Design Systems & Research', decision: 'uncertain' },
  { finding: 'D10a-4 context', title: 'Designer', department: 'Design Systems & Usability Research', decision: 'uncertain' },
  { finding: 'D10a-4 context', title: 'Designer', department: 'Design Systems & UX Architect', decision: 'uncertain' },
  { finding: 'D10a-4 context', title: 'Designer', department: 'UX Architect', decision: 'uncertain' },
  { finding: 'D10a-4 context', title: 'Progettista', department: 'UX Research', decision: 'in_scope', role: 'research' },
  { finding: 'D10a-4 context', title: 'Concepteur', department: 'Design Systems', decision: 'in_scope', role: 'systems' },
  { finding: 'D10a-4 context', title: 'Concepteur', decision: 'uncertain' },
  { finding: 'D10a-4 context', title: 'Progettista', decision: 'uncertain' },
  ...NOT_VISIBLE('D10a-8 design stems', ['Dizajner', 'Dizajner korisničkog iskustva', 'Dizajner proizvoda', 'Σχεδιασμός εμπειρίας χρήστη', 'Σχεδιαστής']),
  { finding: 'D10a-8 design stems', title: 'Designer grafik', decision: 'out_of_scope' },
  // Titles that must stay as they were.
  { finding: 'stays', title: 'Design Systems Designer', decision: 'in_scope', role: 'systems' },
  { finding: 'stays', title: 'UX Researcher', decision: 'in_scope', role: 'research' },
  { finding: 'stays', title: 'Service Designer', decision: 'in_scope', role: 'service' },
  { finding: 'stays', title: 'Content Designer', decision: 'in_scope', role: 'content' },
  { finding: 'stays', title: 'Design Systems Engineer', decision: 'uncertain' },
  // The brief listed `Responsable UX` among the in-scope keeps: it never was (a bare `UX` is ambiguous, `responsable` is a rank), and still is not.
  { finding: 'stays', title: 'Responsable UX', decision: 'uncertain' },
  { finding: 'stays', title: 'Frontend Engineer, Design Systems', decision: 'uncertain' },
];

/** The Checker's re-check of the first fix round (second and last round: R1 to R4). Every title is pinned to its decision. */
const CHECKER_CASES_FIX2: readonly CheckerCase[] = [
  // G1 head segment: the first segment is a job head, the design phrase is its subject. `uncertain`, rule `engine:head-segment`, never in scope.
  ...NOT_VISIBLE('G1 head segment', [
    'Copy Editor, Product Design',
    'Operations Manager, Product Design Studio',
    'Facilities Manager, Design Systems',
    'Purchasing Manager, Product Design',
    'Buyer, Product Design',
    'Sourcing Specialist, Product Design',
    'Technician, UX/UI',
    'Mechanic, Product Design',
    'Nurse, UX Research',
    'Growth Marketer, Design Systems',
    'Technicien, UX/UI',
    'Técnico, UX/UI',
    'Tekniker, UX/UI',
    'Koper, Design Systems',
    // the other delimiters
    'Buyer - Product Design',
    'Buyer – Product Design',
    'Buyer — Product Design',
    'Buyer | Product Design',
    'Buyer / Product Design',
    'Buyer: Product Design',
    'Senior Nurse, UX Research',
    'Nurse, Product Design - AI',
  ]),
  // G1 keeps: a rank or a design word in the first segment, or the phrase in the first segment.
  { finding: 'G1 keeps', title: 'Director, Product Design', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Director, Product Design - AI & Context', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Head of Product Design', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Lead, UX Research', decision: 'in_scope', role: 'research' },
  { finding: 'G1 keeps', title: 'Principal Product Designer, Design Systems Lead', decision: 'in_scope', role: 'systems' },
  { finding: 'G1 keeps', title: 'Product Designer, Growth', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Senior Mobile Product Designer', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Senior Mobile Product Designer, Growth', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Remote - Product Designer', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Vice President, Product Design', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'Designer, Product', decision: 'in_scope', role: 'product' },
  { finding: 'G1 keeps', title: 'UX / UI Designer', decision: 'in_scope', role: 'uxui' },
  { finding: 'G1 keeps', title: 'Design Lead, Design Systems', decision: 'in_scope', role: 'systems' },
  // R2 assistant: a product domain only when ai/voice/virtual/smart/digital stands right before it and nothing makes it a job head.
  ...NOT_VISIBLE('R2 assistant', [
    'Virtual Assistant to the Product Designer',
    'AI Assistant to the Product Designer',
    'Voice Assistant to the Product Designer',
    'Smart Assistant to the Product Designer',
    'Digital Assistant to the Product Designer',
    'Virtual Assistant of the Product Design Lead',
    'Voice Assistant for the Product Designer',
    "Product Designer's Virtual Assistant",
    'Chat Assistant, Product Design',
    'Personal Assistant, Product Design',
  ]),
  { finding: 'R2 assistant', title: 'Product Designer, AI Assistant', decision: 'in_scope', role: 'product' },
  { finding: 'R2 assistant', title: 'Product Designer, Voice Assistant', decision: 'in_scope', role: 'product' },
  { finding: 'R2 assistant', title: 'Product Designer, Smart Assistant', decision: 'in_scope', role: 'product' },
  { finding: 'R2 assistant', title: 'Product Designer, Virtual Assistant', decision: 'in_scope', role: 'product' },
  // R2 exemptions: an exempt phrase never exempts a physical-evidence word elsewhere in the title, and an exempt word is never the job head.
  ...NOT_VISIBLE('R2 exemptions', [
    'Product Designer, Internal Tooling - Foundry Dies',
    'Product Designer, System Components - Brake Pads',
    'Product Designer, Physical Therapy Braces',
    'Product Designer, UI Components - Brake Pads',
    'Product Designer, Internal Tooling - Stamping Die',
    'Business Intelligence Manager, UX/UI',
    'Physical Therapist, UX Research',
    'Physical Therapist UX Research',
  ]),
  { finding: 'R2 exemptions', title: 'Product Designer, UI Components', decision: 'in_scope', role: 'product' },
  { finding: 'R2 exemptions', title: 'Product Designer, Internal Tooling', decision: 'in_scope', role: 'product' },
  { finding: 'R2 exemptions', title: 'Product Designer, Business Intelligence', decision: 'in_scope', role: 'product' },
  { finding: 'R2 exemptions', title: 'Product Designer, Physical Therapy App', decision: 'in_scope', role: 'product' },
  // R3: the English words of physical goods and the bicycle words of every language are physical evidence (uncertain, never in scope).
  ...NOT_VISIBLE('R3 physical goods', [
    'Product Designer – Bicycles',
    'Product Designer – Bikes',
    'Product Designer – Cabinetry',
    'Product Designer – Chairs',
    'Product Designer – Helmets',
    'Product Designer – Baby Strollers',
    'Product Designer – Furniture',
    'Product Designer – Footwear',
    'Product Designer, Brake Systems',
    'Product Designer – Fietsen',
    'Product Designer – Cyklar',
    'Product Designer (m/w/d) – Fahrräder',
  ]),
  ...NOT_VISIBLE('R3 bicycles in every language', [
    'Produktdesigner – Fahrräder',
    'Diseñador de producto – Bicicletas',
    'Concepteur de produits – Vélos',
    'Progettista di prodotto – Biciclette',
    'Projektant produktu – Rowery',
    'Designer de Produto – Bicicletas',
    'Produktdesigner – Cyklar',
    'Productontwerper – Fietsen',
    'Produktdesigner – Möbel',
    'Diseñador de producto – Muebles',
    'Concepteur de produits – Meubles',
    'Progettista di prodotto – Mobili',
    'Projektant produktu – Meble',
    'Designer de Produto – Móveis',
    'Produktdesigner – Möbler',
  ]),
  // R3: a plain product-design phrase of another language is ambiguous; it is a role only next to digital or UX/UI evidence.
  ...NOT_VISIBLE('R3 plain phrase', [
    'Produktdesigner (m/w/d)',
    'Diseñador de producto',
    'Concepteur produit',
    'Designer produit (H/F)',
    'Designer di prodotto',
    'Projektant produktu',
    'Designer de Produto',
    'Produktdesigner',
    'Productontwerper',
    'Produktdesigner - Software',
    'Produktdesigner, Grafik',
  ]),
  { finding: 'R3 evidence', title: 'Produktdesigner UX', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Produktdesigner Digital', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'UX/UI Produktdesigner', decision: 'in_scope', role: 'uxui' },
  { finding: 'R3 evidence', title: 'Diseñador de producto digital', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Concepteur de produits numérique', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Progettista di prodotto digitale', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Projektant produktu cyfrowego', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Designer de produto digital', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Produktdesigner - Mobilapp', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Produktdesigner Digital - Fahrräder', decision: 'uncertain' },
  { finding: 'R3 evidence', title: 'Product Designer (m/w/d)', decision: 'in_scope', role: 'product' },
  { finding: 'R3 evidence', title: 'Product Designer - Digital Banking', decision: 'in_scope', role: 'product' },
  // R4: a design stem of an unlisted language is not defeated by a suffix that names a non-design domain; another design kind keeps it out.
  ...NOT_VISIBLE('R4 stems', ['Dizajner proizvoda – Software', 'Σχεδιαστής προϊόντος – Clinical App', 'Дизайнер интерфейсов – Software', 'プロダクトデザイン – Software', 'Ürün Tasarımcısı – Talent Platform', 'Dizajner korisničkog iskustva – Customer Success', 'Käyttöliittymäsuunnittelija – Recruiting Platform']),
  ...NOT_VISIBLE('R4 stems', ['Designer grafik – Software', 'Dizajner grafički', 'Графический дизайнер', 'グラフィックデザイナー', 'Dizajner proizvoda – Grafički', 'Ürün Tasarımcısı – Oyun Game'], 'out_of_scope'),
];

/**
 * The Checker's second re-check (third and last fix round: G1 to G4). Every title is pinned to its decision. `G1 grammar`: held by the closed
 * grammar (`uncertain`, rule `engine:grammar`). `G1 excluded`: an exclude row fires too (an include next to an exclude is `uncertain`).
 * `G1 residual`: a DOMAIN in a TAIL that no exclude or evidence row lists (`Trombones`): `in_scope`, the Lead accepted the residual. A JOB NOUN in a tail is held since K1 (`K1 tail`).
 */
const CHECKER_CASES_FIX3: readonly CheckerCase[] = [
  ...NOT_VISIBLE('G1 grammar', [
    'Buyer (Product Design)',
    'Buyer(Product Design)',
    'Nurse UX Research',
    'Acheteur—Product Design',
    'Acheteur–Product Design',
    'Head Chef, Product Design',
    'Chef de cuisine, Product Design',
    'Head Chef Product Design',
    'Product Design Buyer',
    'Senior Buyer, Product Design',
    'Lead Generation, UX/UI',
    'SRE Design Systems',
    'Quantitative Analyst UX Research',
    'Director, Buyer, Product Design',
    'Buyer [Product Design]',
    'Fintech Product Designer',
    'Product Designer Fintech',
    'Product Designer Buyer',
    'Virtual Assistant for Product Design',
    'Virtual Assistant Supporting the Product Designer',
    'Smart Assistant for a Product Designer',
    'AI Assistant to the Product Designer',
    'Product Designer Intern 2027',
    'Produktdesigner Digital für Druckmaschinen',
    'Progettista di prodotto digitale – stampi per iniezione',
    'Produktdesigner mobilkranar',
    'diseñador de producto digital twin fábrica',
  ]),
  ...NOT_VISIBLE('G1 excluded', ['Design Engineer, Product Design', 'Graphic Designer, Product Design']),
  // The documented residual: a DOMAIN in a tail that no exclude or evidence row lists stays in scope; a job noun in a tail is held since K1.
  { finding: 'K1 tail', title: 'Product Designer, Buyer', decision: 'uncertain' },
  { finding: 'K1 tail', title: 'UX/UI, Nurse', decision: 'uncertain' },
  { finding: 'K1 tail', title: 'Product Design [Buyer]', decision: 'uncertain' },
  { finding: 'G1 residual', title: 'Product Designer – Trombones', decision: 'in_scope', role: 'product' },
  // G1 keeps: the grammar holds none of these.
  ...[
    ['Senior Staff Product Designer', 'product'],
    ['Lead UX/UI Designer', 'uxui'],
    ['Head of Product Design', 'product'],
    ['Director of Design Systems', 'systems'],
    ['Product Design Intern (2027)', 'product'],
    ['Freelance Product Designer (Remote)', 'product'],
    ['Product Designer II', 'product'],
    ['Product Design Lead', 'product'],
    ['Product Designer Intern', 'product'],
    ['UX UI Product Designer', 'uxui'],
    ['Interaction Design Lead', 'interaction'],
    ['Product Designer, AI Models', 'product'],
    ['Principal Product Designer, Design Systems Lead', 'systems'],
    ['Product Designer - Figma Weave (Tel Aviv, Israel)', 'product'],
    ['Director, Product Design', 'product'],
    ['Director, Product Design - AI & Context', 'product'],
    ['Senior Mobile Product Designer', 'product'],
    ['Digital Product Designer', 'product'],
    ['Working Student Product Design', 'product'],
    ['Product Designer (Remote - EMEA)', 'product'],
    ['UX / UI Designer', 'uxui'],
    ['Designer, UX', 'uxui'],
    ['Produktdesigner - Mobilapp', 'product'],
    ['Produktdesigner Digital', 'product'],
  ].map(([title, role]): CheckerCase => ({ finding: 'G1 keeps', title, decision: 'in_scope', role })),
  // G2: the assistant exemption is for a product domain in a TAIL, never for a head word.
  ...NOT_VISIBLE('G2 assistant', ['Assistant to the Product Designer', 'Virtual Assistant to the Product Designer', 'Voice Assistant for Product Design', 'AI Assistant, Product Design', 'Digital Assistant - UX Research']),
  { finding: 'G2 assistant', title: 'Product Designer, AI Assistant', decision: 'in_scope', role: 'product' },
  { finding: 'G2 assistant', title: 'Product Designer – Voice Assistant', decision: 'in_scope', role: 'product' },
  // G3: whole-word evidence and the machine, crane and injection words.
  ...NOT_VISIBLE('G3 whole words', ['Produktdesigner Digitaldruck', 'Produktdesigner Smart Home Geräte', 'Produktdesigner mobilkranar', 'Produktdesigner mobilappkran', 'Projektant produktu cyfrowykran', 'Produktdesigner Webbkran']),
  ...NOT_VISIBLE('G3 physical goods', [
    'Product Designer – Cranes',
    'Product Designer, Packaging Machines',
    'Produktdesigner – Maschinen',
    'Diseñador de producto – Máquinas',
    'Concepteur de produits – Machines',
    'Progettista di prodotto – Macchine',
    'Projektant produktu – Maszyny',
    'Designer de Produto – Máquinas',
    'Produktdesigner – Maskiner',
    'Produktdesigner – Kran',
    'Diseñador de producto – Grúas',
    'Concepteur de produits – Grues',
    'Progettista di prodotto – Gru',
    'Projektant produktu – Żurawie',
    'Product Designer – Injection Molds',
    'Concepteur produit – Moulage',
  ]),
  { finding: 'G3 whole words', title: 'Produktdesigner - Mobilappar', decision: 'in_scope', role: 'product' },
  { finding: 'G3 whole words', title: 'Produktdesigner - Mobila tjänster', decision: 'in_scope', role: 'product' },
  // G4: a stem is also protected when the English generic design rows fire next to it.
  ...NOT_VISIBLE('G4 stems', ['Dizajner – Software Design', 'Дизайнер интерфейсов – Design Software']),
  { finding: 'G4 stems', title: 'Designer Advocate (Berlin, Germany)', decision: 'out_of_scope' },
];

/**
 * Fourth fix round (H1 to H3): the Checker's third re-check, and the recall cost of the two tables (H2). The Checker's titles are held by
 * `engine:grammar` unless an exclude row fires first (`Platform Product Design Engineer`).
 */
const CHECKER_CASES_FIX4: readonly CheckerCase[] = [
  ...NOT_VISIBLE('H1 grammar', [
    'Chief of Staff, Product Design',
    'Product Design Chief of Staff',
    'Chief of Staff, UX Design',
    'Chief of Staff - Product Design',
    'Chief of Staff (Product Design)',
    'Chief of Staff—Product Design',
    'Chief of Staff / Product Design',
    'Chef de programme UX Research',
    'Head Chef, Product Design',
  ]),
  ...NOT_VISIBLE('H2 job heads', [
    'Contract Specialist, Product Design',
    'Contract Manager for Product Design',
    'Growth Manager, Product Design',
    'Program Manager II, Design Systems',
    'UX Research Program Manager',
    'Program Manager, UX onderzoek',
    'Contract Specialist - Product Design',
    'Contract Specialist (Product Design)',
    'Contract Specialist—Product Design',
    'Contract Specialist / Product Design',
    'Growth Manager - Product Design',
    'Growth Manager (Product Design)',
    'Growth Manager—Product Design',
    'Program Manager II - Design Systems',
    'Program Manager II (Design Systems)',
    'Program Manager II—Design Systems',
    'Program Manager II / Design Systems',
    'Platform Product Design Engineer',
  ]),
  // The recall cost of H2 (hidden is acceptable): a manager or a program manager BEFORE the phrase, a contract or a staff word that is not next to it.
  ...NOT_VISIBLE('H2 recall', ['Manager, Design Systems', 'Senior Manager, Design Systems', 'DesignOps Program Manager', 'Product Designer Contract', 'Staff, Product Design', 'Product Design Staff', 'Contract, Product Design']),
  // H2 keeps: ranks, employment types and the manager or specialist AFTER the phrase stay in scope.
  ...[
    ['Product Design Manager', 'product'],
    ['Design Systems Specialist', 'systems'],
    ['Principal Product Designer, Design Systems Lead', 'systems'],
    ['Director of Design Systems', 'systems'],
    ['Director, Product Design', 'product'],
    ['Head of Product Design', 'product'],
    ['Staff Product Designer', 'product'],
    ['Senior Staff Product Designer', 'product'],
    ['Staff Principal Product Designer', 'product'],
    ['Contract Product Designer', 'product'],
    ['Lead UX/UI Designer', 'uxui'],
    ['Product Design Intern (2027)', 'product'],
    ['Freelance Product Designer (Remote)', 'product'],
    ['Design systemen specialist', 'systems'],
    ['Especialista en sistemas de diseño', 'systems'],
  ].map(([title, role]): CheckerCase => ({ finding: 'H2 keeps', title, decision: 'in_scope', role })),
];

/**
 * The Checker's re-check 4 (fifth and last fix round: K1 to K3). `K1 tails`: a job noun in a TAIL segment holds the title, in every delimiter form (the form
 * here is the Checker's; `fix5.test.ts` generates the others). `K2 pre`: a connector or a modifier that does not touch the phrase, or a head before the
 * delimiter that is not only ranks. `K1 keeps`, `K2 keeps`: the tails and the heads that stay in scope.
 */
const CHECKER_CASES_FIX5: readonly CheckerCase[] = [
  ...NOT_VISIBLE('K1 tails', [
    'UX Research—Program Manager',
    'Product Design—Chief of Staff',
    'UX Research – Project Manager',
    'UX Research – Project Coordinator',
    'Service Design – Programme Manager',
    'Design Systems – Release Manager',
    'Design Systems – Solutions Consultant',
    'Product Designer, Head of Operations',
    'Product Designer - Director of Operations',
  ]),
  ...NOT_VISIBLE('K2 pre', [
    'Vice President of Growth, Product Design',
    'Head of Growth (Product Design)',
    'Head of Platform (Design Systems)',
    'Director of AI / UX Research',
    'Head of Web – Design Systems',
    'UX Research Growth Manager',
    'Leiter KI (UX-Design)',
    'Directeur du numérique — Concepteur UX',
    'Hoofd Web (UX-ontwerp)',
    'Director de IA (Diseño UX/UI)',
    'Diretor de IA (Design de Serviço)',
    'Head of Growth Product Design',
    'Head of Mobile Product Designer',
  ]),
  ...[
    ['Principal Product Designer, Design Systems Lead', 'systems'],
    ['Product Designer, Design Systems Specialist', 'systems'],
    ['Product Designer, AI Models', 'product'],
    ['Product Designer, CMS', 'product'],
    ['Product Designer, Core Experience', 'product'],
    ['Product Designer, FigJam', 'product'],
    ['Product Designer - Figma Weave (Tel Aviv, Israel)', 'product'],
    ['Product Designer - US Government', 'product'],
    ['Product Designer, Internship - US Government', 'product'],
    ['Director, Product Design - AI & Context', 'product'],
    ['Director, Product Design - Systems & Infrastructure', 'product'],
    ['Product Designer, AI Assistant', 'product'],
  ].map(([title, role]): CheckerCase => ({ finding: 'K1 keeps', title, decision: 'in_scope', role })),
  ...[
    ['Head of Product Design', 'product'],
    ['Director of Design Systems', 'systems'],
    ['Senior Mobile Product Designer', 'product'],
    ['Lead Growth Product Designer', 'product'],
    ['Leiter UX-Design', 'uxui'],
    ['Vice President of Product Design', 'product'],
    ['VP of Design Systems', 'systems'],
    ['Staff Growth Product Designer', 'product'],
    ['Director of Design, Product Design', 'product'],
  ].map(([title, role]): CheckerCase => ({ finding: 'K2 keeps', title, decision: 'in_scope', role })),
];

/**
 * Sixth fix round (K4 to K6), from the Checker's re-check 5: `<Team> - <Job>` titles, where the first segment is a discipline and the TAIL is the job. Held: the job is not
 * a closed class a noun list can cover, so after a bare discipline only ranks, agent nouns, design words and region markers may follow (K4). Kept: a job head
 * (`Product Designer, Growth`) and a team followed by a job that is made of those words.
 */
const CHECKER_CASES_FIX6: readonly CheckerCase[] = [
  ...NOT_VISIBLE('K4 team then job', [
    'Product Design — Copy Editor',
    'UX-Design — Projektleiterin',
    'UX Research — Virtual Assistant Supporting the Research Team',
    'Product Design — VP of Merchandising',
    'Product Design — Lead UX Research Transcriptionist',
    'UX Research — Transcriptionist',
    'UX Research — Virtual Assistant (Remote)',
    'Concepteur UX — Technicienne',
    'UX-ontwerp — Programmamanager',
    'UX-designer — Projektledare',
    'Design Systeme — Lektorin',
    'Sistemas de diseño — Editora',
    'Système de design — Correcteur',
    'Design Systemen — Eindredacteur',
    'Sistemas de design — Revisor',
    'Sistemi di design — Redattore',
    'Badania użytkowników — Redaktor',
    'Designsystem — Redaktor',
    'Product Design, Growth',
    'Design Systems — Trombones',
  ]),
  ...[
    ['Product Designer, Growth', 'product'],
    ['Director, Product Design - AI & Context', 'product'],
    ['Principal Product Designer, Design Systems Lead', 'systems'],
    ['Product Design Intern (2027)', 'product'],
    ['Product Design Lead - Payments', 'product'],
    ['Product Design — Senior Product Designer', 'product'],
    ['UX Research — Lead UX Researcher', 'research'],
    ['Product Design — Designer', 'product'],
    ['Product Design - EMEA', 'product'],
    ['Product Design — Remote', 'product'],
    ['Product Design — Senior Product Designer, Growth', 'product'],
  ].map(([title, role]): CheckerCase => ({ finding: 'K4 keeps', title, decision: 'in_scope', role })),
];

/**
 * Seventh fix round (M1 to M4), from the Checker's re-check 6. M1: a region or work-mode segment (`(EU)`, `(EMEA)`, `[DACH]`, `- Remote -`) between a bare discipline and its job is transparent: the job is the next
 * segment with content of its own, and it is closed. M2: a word only an ambiguous row covers (`copywriter`, a bare `researcher`) is no design word for the job segment, and the writer and researcher
 * agent nouns of the nine languages do not stand alone there. Kept: a designer agent noun and a design phrase of an include row.
 */
const CHECKER_CASES_FIX7: readonly CheckerCase[] = [
  ...NOT_VISIBLE('M1 region segment', [
    'Mobile UX Research (EU) — Panel Scheduler',
    'Product Design (EMEA) — Watch Designer',
    'UX Research (EMEA) — Virtual Assistant Supporting the Research Team',
    'Mobile UX Research — EU Panel Scheduler',
    'Mobile UX Research (Remote) — Panel Scheduler',
    'Mobile UX Research (Berlin) — Panel Scheduler',
    'UX Research — Director of Panel Scheduling',
    'UX Research — Lead for Panel Scheduling',
    'UX Research — Scheduler',
    'Design Systeme (DACH) — Lizenzbeauftragte',
    'Sistemas de diseño (Europa) — Responsable de licitaciones',
    'Système de design (Europe) — Documentaliste',
    'Design Systemen (Benelux) — Contractbeheerder',
    'Sistemas de design (LATAM) — Agendadora de entrevistas',
    'Sistemi di design (Europa) — Responsabile gare',
    'Badania użytkowników (EU) — Opiekun panelu badawczego',
    'Designsystem (Nordics) — Licenssamordnare',
    'Product Design [DACH] - Remote - Watch Designer',
  ]),
  ...NOT_VISIBLE('M2 ambiguous word', [
    'UX Research — Copywriter',
    'UX Research — Lead Copywriter',
    'Design Systeme — Texter',
    'Sistemas de diseño — Redactor',
    'Système de design — Rédacteur',
    'Sistemas de design — Redator',
    'Sistemi di design — Copywriter',
    'Design Systemen — Copywriter',
    'Badania użytkowników — Copywriter',
    'Designsystem — Copywriter',
    'UX Research — Researcher',
    'UX Research — Creative',
    'Product Design — Research',
    'Product Design — Design',
    'Product Designer, Information Architect',
    'Product Designer, Creative Director',
    'Copywriter, UX Research',
    'UX Research Copywriter',
  ]),
  ...[
    ['UX Research — Designer', 'research'],
    ['UX Research — UX Researcher', 'research'],
    ['UX Research — Lead UX Researcher', 'research'],
    ['Product Design (EMEA) — Designer', 'product'],
    ['Product Design (EU) — Senior Product Designer', 'product'],
    ['Product Design (Remote)', 'product'],
    ['Product Design - EMEA', 'product'],
    ['Product Designer, Design Systems Specialist', 'systems'],
    ['Principal Product Designer, Design Systems Lead', 'systems'],
  ].map(([title, role]): CheckerCase => ({ finding: 'M1 M2 keeps', title, decision: 'in_scope', role })),
];

export const CHECKER_CASES: readonly CheckerCase[] = [...CHECKER_CASES_FIX1, ...CHECKER_CASES_FIX2, ...CHECKER_CASES_FIX3, ...CHECKER_CASES_FIX4, ...CHECKER_CASES_FIX5, ...CHECKER_CASES_FIX6, ...CHECKER_CASES_FIX7];

/** The ten job heads of the head matrix (G1), per language: none is a design word and none is a rank. Typed here, read by `fix3.test.ts`. */
export const JOB_HEADS: Readonly<Record<string, readonly string[]>> = {
  en: ['Buyer', 'Nurse', 'Technician', 'Mechanic', 'Plumber', 'Welder', 'Driver', 'Cook', 'Electrician', 'Copy Editor'],
  de: ['Einkäufer', 'Krankenpfleger', 'Techniker', 'Mechaniker', 'Klempner', 'Schweißer', 'Fahrer', 'Koch', 'Elektriker', 'Buchhalter'],
  es: ['Comprador', 'Enfermero', 'Técnico', 'Mecánico', 'Fontanero', 'Soldador', 'Conductor', 'Cocinero', 'Electricista', 'Contable'],
  fr: ['Acheteur', 'Infirmier', 'Technicien', 'Mécanicien', 'Plombier', 'Soudeur', 'Chauffeur', 'Cuisinier', 'Électricien', 'Comptable'],
  nl: ['Inkoper', 'Verpleegkundige', 'Technicus', 'Monteur', 'Loodgieter', 'Lasser', 'Chauffeur', 'Kok', 'Elektricien', 'Boekhouder'],
  pt: ['Comprador', 'Enfermeiro', 'Técnico', 'Mecânico', 'Encanador', 'Soldador', 'Motorista', 'Cozinheiro', 'Eletricista', 'Contabilista'],
  it: ['Acquirente', 'Infermiere', 'Tecnico', 'Meccanico', 'Idraulico', 'Saldatore', 'Autista', 'Cuoco', 'Elettricista', 'Contabile'],
  pl: ['Kupiec', 'Pielęgniarka', 'Technik', 'Mechanik', 'Hydraulik', 'Spawacz', 'Kierowca', 'Kucharz', 'Elektryk', 'Księgowa'],
  sv: ['Inköpare', 'Sjuksköterska', 'Tekniker', 'Mekaniker', 'Rörmokare', 'Svetsare', 'Förare', 'Kock', 'Elektriker', 'Bokförare'],
};

/** A design phrase of each language (an include row), for the head matrix. */
export const DESIGN_PHRASE_BY_LANGUAGE: Readonly<Record<string, string>> = {
  en: 'Product Design',
  de: 'UX-Designer',
  es: 'Diseñador UX/UI',
  fr: 'Concepteur UX',
  nl: 'UX-ontwerper',
  pt: 'Designer UX/UI',
  it: 'Progettista UX',
  pl: 'Projektant UX/UI',
  sv: 'UX-designer',
};

/** Context cases of D10a-4 (the department and team step counts every role a context names). */
const CONTEXT_CASES_D10A4: readonly ContextCase[] = [
  { title: 'Designer', department: 'Design Systems & Research', team: null, decision: 'uncertain', why: 'a bare research names a second role (hint)' },
  { title: 'Designer', department: 'Design Systems & Usability Research', team: null, decision: 'uncertain', why: 'a loose second role counts' },
  { title: 'Designer', department: 'Design Systems & UX Architect', team: null, decision: 'uncertain', why: 'a loose second role counts' },
  { title: 'Designer', department: 'UX Architect', team: null, decision: 'uncertain', why: 'a context that names only a loose role does not raise' },
  { title: 'Designer', department: 'Research', team: null, decision: 'uncertain', why: 'a bare research is not an exact role' },
  { title: 'Designer', department: 'Usability', team: null, decision: 'uncertain', why: 'a bare usability is not an exact role' },
  { title: 'Designer', department: 'Design Systems', team: 'Researcher', decision: 'uncertain', why: 'the team names a second role' },
  { title: 'Designer', department: 'UX Research', team: 'Research', decision: 'in_scope', role: 'research', why: 'the same role twice is one role' },
  { title: 'Designer', department: 'UX Research', team: 'Usability Research', decision: 'in_scope', role: 'research', why: 'an exact and a loose row of the same role' },
  { title: 'Progettista', department: 'UX Research', team: null, decision: 'in_scope', role: 'research', why: 'progettista is Designer-like' },
  { title: 'Concepteur', department: 'Design Systems', team: null, decision: 'in_scope', role: 'systems', why: 'concepteur is Designer-like' },
  { title: 'Conceptrice', department: null, team: 'Service Design', decision: 'in_scope', role: 'service', why: 'conceptrice is Designer-like' },
  { title: 'Concepteur', department: 'Design', team: null, decision: 'uncertain', why: 'Design alone names no role' },
  { title: 'Designer', department: 'Customer Service', team: 'Design Systems', decision: 'uncertain', why: 'a new exclude term in the other field blocks the raise' },
];

export const CONTEXT_CASES: readonly ContextCase[] = [...BASE_CONTEXT_CASES, ...CONTEXT_CASES_D10A4];

/** A phrase that names exactly one role, for the role-pair table (D10a-5). The keys are roles of `lib/taxonomy.ts`; a role without a phrase fails the test. */
export const ROLE_PHRASES: Readonly<Record<string, string>> = {
  product: 'Product Designer',
  uxui: 'UX Designer',
  interaction: 'Interaction Designer',
  research: 'UX Researcher',
  content: 'Content Designer',
  systems: 'Design Systems Lead',
  service: 'Service Designer',
  ops: 'Design Ops Manager',
};

/** Common true positives of every role and language: each must stay `in_scope` with this role (the new exclude tables must not touch them). */
export interface TruePositiveCase {
  readonly title: string;
  readonly role: string;
}
export const TRUE_POSITIVE_CASES: readonly TruePositiveCase[] = [
  { title: 'Product Designer', role: 'product' },
  { title: 'Senior Product Designer', role: 'product' },
  { title: 'Staff Product Designer', role: 'product' },
  { title: 'Lead Product Designer (m/f/d)', role: 'product' },
  { title: 'Junior Product Designer', role: 'product' },
  { title: 'Principal Product Designer', role: 'product' },
  { title: 'Product Design Lead', role: 'product' },
  { title: 'Product Design Intern', role: 'product' },
  { title: 'Senior Product Designer, Growth', role: 'product' },
  { title: 'Product Designer - Payments', role: 'product' },
  { title: 'Product Designer (Remote)', role: 'product' },
  { title: 'UX Designer', role: 'uxui' },
  { title: 'Senior UX/UI Designer', role: 'uxui' },
  { title: 'UI Designer', role: 'uxui' },
  { title: 'UX Designer (all genders)', role: 'uxui' },
  { title: 'Lead UX Designer', role: 'uxui' },
  { title: 'UI/UX Designer', role: 'uxui' },
  { title: 'UX & UI Designer', role: 'uxui' },
  { title: 'Interaction Designer', role: 'interaction' },
  { title: 'Senior Interaction Designer', role: 'interaction' },
  { title: 'UX Researcher', role: 'research' },
  { title: 'Senior UX Researcher', role: 'research' },
  { title: 'User Researcher', role: 'research' },
  { title: 'Staff User Researcher', role: 'research' },
  { title: 'Lead UX Researcher (m/w/d)', role: 'research' },
  { title: 'Content Designer', role: 'content' },
  { title: 'Senior Content Designer', role: 'content' },
  { title: 'UX Writer', role: 'content' },
  { title: 'Senior UX Writer', role: 'content' },
  { title: 'Design Systems Designer', role: 'systems' },
  { title: 'Senior Design Systems Designer', role: 'systems' },
  { title: 'Design Systems Lead', role: 'systems' },
  { title: 'Design Systems Manager', role: 'systems' },
  { title: 'Service Designer', role: 'service' },
  { title: 'Senior Service Designer', role: 'service' },
  { title: 'Service Design Lead', role: 'service' },
  { title: 'Design Ops Manager', role: 'ops' },
  { title: 'Design Operations Lead', role: 'ops' },
  { title: 'Diseñador de producto digital', role: 'product' },
  { title: 'Diseñadora UX/UI senior', role: 'uxui' },
  { title: 'Investigador UX', role: 'research' },
  { title: 'Diseñador de interacción', role: 'interaction' },
  { title: 'Diseñadora de contenidos', role: 'content' },
  { title: 'Especialista en sistemas de diseño', role: 'systems' },
  { title: 'Diseñador de servicios', role: 'service' },
  { title: 'Produktdesigner UX (m/w/d)', role: 'product' },
  { title: 'Senior UX Designer*in', role: 'uxui' },
  { title: 'UX Researcher (w/m/d)', role: 'research' },
  { title: 'Interaktionsdesigner:in', role: 'interaction' },
  { title: 'Content Designerin', role: 'content' },
  { title: 'Service Designer (m/w/d)', role: 'service' },
  { title: 'Designsysteme Manager (m/w/d)', role: 'systems' },
  { title: 'Designer produit numérique (H/F)', role: 'product' },
  { title: 'Concepteur UX', role: 'uxui' },
  { title: 'Chercheuse UX', role: 'research' },
  { title: 'Concepteur de service', role: 'service' },
  { title: 'Rédactrice UX', role: 'content' },
  { title: 'UX-ontwerper', role: 'uxui' },
  { title: 'Interactieontwerper', role: 'interaction' },
  { title: 'Gebruikersonderzoeker', role: 'research' },
  { title: 'Serviceontwerper', role: 'service' },
  { title: 'Digitale productontwerper', role: 'product' },
  { title: 'Designer de Produto Digital', role: 'product' },
  { title: 'Designer UX/UI Sênior', role: 'uxui' },
  { title: 'Pesquisador UX', role: 'research' },
  { title: 'Designer de interação', role: 'interaction' },
  { title: 'Designer de serviços', role: 'service' },
  { title: 'Designer di prodotto digitale', role: 'product' },
  { title: 'Progettista UX', role: 'uxui' },
  { title: 'Ricercatore UX', role: 'research' },
  { title: 'Designer di contenuti', role: 'content' },
  { title: 'Projektant produktów cyfrowych', role: 'product' },
  { title: 'Projektant UX/UI', role: 'uxui' },
  { title: 'Badacz UX', role: 'research' },
  { title: 'Projektant interakcji', role: 'interaction' },
  { title: 'Produktdesigner UX', role: 'product' },
  { title: 'UX-designer', role: 'uxui' },
  { title: 'Användarforskare', role: 'research' },
  { title: 'Innehållsdesigner', role: 'content' },
  { title: 'Tjänstedesigner', role: 'service' },
];

/**
 * The 25 real `in_scope` records of the recorded samples (rows D7 to D8d), inlined so the regression test and the behaviour
 * fingerprint do not depend on `docs/`: each distinct title, how many records carry it, the role the rules gave before D10a's
 * fix round. `samples.test.ts` checks the table against the samples when they are present.
 */
export interface RealInScopeCase {
  readonly title: string;
  readonly role: string;
  readonly records: number;
}
export const REAL_IN_SCOPE_CASES: readonly RealInScopeCase[] = [
  { title: 'Director, Product Design - AI & Context', role: 'product', records: 1 },
  { title: 'Director, Product Design - Systems & Infrastructure', role: 'product', records: 1 },
  { title: 'Product Designer, AI Models', role: 'product', records: 1 },
  { title: 'Product Designer, CMS', role: 'product', records: 1 },
  { title: 'Product Designer, Core Experience', role: 'product', records: 1 },
  { title: 'Product Designer, FigJam', role: 'product', records: 1 },
  { title: 'Product Designer - Figma Weave (Tel Aviv, Israel)', role: 'product', records: 1 },
  { title: 'Product Designer, Growth', role: 'product', records: 1 },
  { title: 'Product Design Intern (2027)', role: 'product', records: 1 },
  { title: 'Product Designer', role: 'product', records: 2 },
  { title: 'Product Designer - US Government', role: 'product', records: 2 },
  { title: 'Product Designer, Internship', role: 'product', records: 2 },
  { title: 'Product Designer, Internship - US Government', role: 'product', records: 3 },
  { title: 'Product Designer, New Grad', role: 'product', records: 2 },
  { title: 'Product Designer, New Grad - US Government', role: 'product', records: 3 },
  { title: 'Director, Product Design', role: 'product', records: 1 },
  { title: 'Principal Product Designer, Design Systems Lead', role: 'systems', records: 1 },
];

/** The plain product-design phrase of each language that has a digital-evidence table (R3), for the evidence tests. */
export const PRODUCT_PHRASE_BY_LANGUAGE: Readonly<Record<string, string>> = {
  es: 'Diseñador de producto',
  de: 'Produktdesigner',
  fr: 'Concepteur de produits',
  it: 'Progettista di prodotto',
  pt: 'Designer de Produto',
  pl: 'Projektant produktu',
  sv: 'Produktdesigner',
};

/**
 * One literal for EVERY regex source of `DIGITAL_EVIDENCE` of each language, plus every inflection the table lists (a source without a literal fails the
 * evidence test). The evidence is a WHOLE WORD (G3): each literal lifts the phrase, and the same literal with letters glued on lifts nothing.
 */
export const DIGITAL_EVIDENCE_LITERALS: Readonly<Record<string, readonly string[]>> = {
  es: ['digital', 'digitales', 'app', 'apps', 'web', 'mobile', 'móvil', 'móviles'],
  de: ['digital', 'digitale', 'digitaler', 'digitales', 'digitalen', 'digitalem', 'app', 'apps', 'web', 'mobile', 'mobil'],
  fr: ['numérique', 'numériques', 'digital', 'digitale', 'digitales', 'digitals', 'app', 'apps', 'web', 'mobile'],
  it: ['digitale', 'digitali', 'app', 'apps', 'web', 'mobile'],
  pt: ['digital', 'digitais', 'app', 'apps', 'web', 'mobile'],
  pl: ['cyfrowy', 'cyfrowa', 'cyfrowe', 'cyfrowego', 'cyfrowej', 'cyfrowych', 'cyfrowym', 'cyfrowymi', 'app', 'apps', 'aplikacja', 'aplikacje', 'aplikacji', 'aplikacjami', 'aplikacjom', 'aplikacjach', 'web', 'mobilny', 'mobilna', 'mobilne', 'mobilnego', 'mobilnej', 'mobilnych', 'mobilnym', 'mobilnymi', 'mobile'],
  sv: ['digital', 'digitala', 'digitalt', 'app', 'appar', 'webb', 'web', 'webbapp', 'webbappar', 'webbplats', 'webbplatser', 'mobil', 'mobila', 'mobilen', 'mobilapp', 'mobilappar', 'mobile'],
};

/**
 * H3: JOB NOUNS in the nine languages (a job a person holds, never a rank, an employment type, a level or a design word). Typed here, read by `fix4.test.ts`, which
 * generates titles from them around six design phrases and requires every one to be held (`uncertain` or `out_of_scope`), and which fails when a word of this table enters
 * the PRE or the POST table of the grammar. The explicit exceptions are listed apart (`JOB_NOUN_POST_EXCEPTIONS`, `JOB_NOUN_CONDITIONAL_EXCEPTIONS`).
 * Original spelling (diacritics kept): the test folds it like the engine does.
 */
export const JOB_NOUNS: Readonly<Record<string, readonly string[]>> = {
  en: ['officer', 'partner', 'consultant', 'coordinator', 'administrator', 'analyst', 'advisor', 'strategist', 'planner', 'executive', 'producer', 'recruiter', 'buyer', 'engineer', 'developer', 'scientist', 'technician', 'nurse', 'teacher', 'chef', 'driver', 'clerk', 'accountant', 'lawyer', 'counsel', 'auditor', 'architect', 'controller', 'supervisor', 'representative', 'agent', 'program', 'programme', 'chief', 'assistant', 'secretary', 'mechanic', 'electrician', 'plumber', 'cook', 'welder', 'pharmacist', 'therapist', 'trainer', 'tester', 'operator'],
  de: ['Einkäufer', 'Krankenpfleger', 'Techniker', 'Mechaniker', 'Klempner', 'Schweißer', 'Fahrer', 'Koch', 'Elektriker', 'Buchhalter', 'Berater', 'Entwickler', 'Ingenieur', 'Sachbearbeiter', 'Referent', 'Koordinator', 'Analyst', 'Assistent', 'Sekretär', 'Anwalt', 'Lehrer', 'Arzt', 'Verkäufer', 'Kaufmann', 'Programm'],
  es: ['Comprador', 'Enfermero', 'Técnico', 'Mecánico', 'Fontanero', 'Soldador', 'Conductor', 'Cocinero', 'Electricista', 'Contable', 'Consultor', 'Desarrollador', 'Ingeniero', 'Analista', 'Asesor', 'Coordinador', 'Administrador', 'Abogado', 'Programa', 'Asistente', 'Vendedor', 'Profesor', 'Médico', 'Secretario', 'Oficial'],
  fr: ['Acheteur', 'Infirmier', 'Technicien', 'Mécanicien', 'Plombier', 'Soudeur', 'Chauffeur', 'Cuisinier', 'Électricien', 'Comptable', 'Consultant', 'Développeur', 'Ingénieur', 'Analyste', 'Conseiller', 'Coordinateur', 'Administrateur', 'Avocat', 'Programme', 'Chef', 'Cheffe', 'Assistant', 'Vendeur', 'Professeur', 'Médecin', 'Secrétaire', 'Chargé'],
  nl: ['Inkoper', 'Verpleegkundige', 'Technicus', 'Monteur', 'Loodgieter', 'Lasser', 'Kok', 'Elektricien', 'Boekhouder', 'Adviseur', 'Ontwikkelaar', 'Ingenieur', 'Analist', 'Coördinator', 'Beheerder', 'Advocaat', 'Programma', 'Assistent', 'Verkoper', 'Docent', 'Secretaris', 'Medewerker'],
  pt: ['Enfermeiro', 'Mecânico', 'Encanador', 'Motorista', 'Cozinheiro', 'Eletricista', 'Contabilista', 'Desenvolvedor', 'Engenheiro', 'Assessor', 'Coordenador', 'Advogado', 'Programa', 'Assistente', 'Vendedor', 'Professor', 'Médico', 'Secretário'],
  it: ['Acquirente', 'Infermiere', 'Tecnico', 'Meccanico', 'Idraulico', 'Saldatore', 'Autista', 'Cuoco', 'Elettricista', 'Contabile', 'Consulente', 'Sviluppatore', 'Ingegnere', 'Analista', 'Consigliere', 'Coordinatore', 'Amministratore', 'Avvocato', 'Programma', 'Assistente', 'Venditore', 'Insegnante', 'Medico', 'Segretario'],
  pl: ['Kupiec', 'Pielęgniarka', 'Technik', 'Mechanik', 'Hydraulik', 'Spawacz', 'Kierowca', 'Kucharz', 'Elektryk', 'Księgowa', 'Konsultant', 'Programista', 'Inżynier', 'Analityk', 'Doradca', 'Koordynator', 'Administrator', 'Prawnik', 'Program', 'Asystent', 'Sprzedawca', 'Nauczyciel', 'Lekarz', 'Sekretarka'],
  sv: ['Inköpare', 'Sjuksköterska', 'Tekniker', 'Mekaniker', 'Rörmokare', 'Svetsare', 'Förare', 'Kock', 'Elektriker', 'Bokförare', 'Konsult', 'Utvecklare', 'Ingenjör', 'Analytiker', 'Rådgivare', 'Koordinator', 'Administratör', 'Advokat', 'Program', 'Assistent', 'Säljare', 'Lärare', 'Läkare', 'Sekreterare'],
};

/**
 * H3 exceptions, the only ones: the manager and specialist words of every language MAY follow the design phrase (`Product Design Manager`,
 * `Design Systems Specialist`): POST words, never PRE. Every other form (before the phrase, with a delimiter, with a level) is held for them too.
 */
export const JOB_NOUN_POST_EXCEPTIONS: readonly string[] = ['manager', 'Managers', 'Managerin', 'Verantwortlicher', 'Verantwortliche', 'Geschäftsführer', 'Geschäftsführerin', 'Manageuse', 'Verantwoordelijke', 'Gerente', 'Gerentes', 'Kierownik', 'Kierowniczka', 'Ansvarig', 'specialist', 'Spezialist', 'Spezialistin', 'Spécialiste', 'Especialista', 'Specialista', 'Specjalista'];

/** `staff` and `contract` are a rank and an employment type only DIRECTLY before the phrase (`Staff Product Designer`, `Contract UX Researcher`): `<noun> <phrase>` and `<Rank> <noun> <phrase>` are the only forms that may stay in scope. */
export const JOB_NOUN_CONDITIONAL_EXCEPTIONS: readonly string[] = ['staff', 'contract'];

/** `lead`, `head` and `director` are ranks (PRE words, so also POST words): they are on neither noun list and stay in scope in every position. */
export const RANK_NOUN_EXCEPTIONS: readonly string[] = ['lead', 'head', 'director'];

/** The six design phrases of the H3 matrix. */
export const H3_PHRASES: readonly string[] = ['Product Design', 'Product Designer', 'UX Research', 'Design Systems', 'UX/UI', 'Service Design'];
