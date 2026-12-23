/**
 * Data tables of the matching normaliser (row D10a). They are part of the versioned rule tables:
 * a change here changes the digest and needs a new `ROLE_RULES_VERSION` (see `rules.history.json`).
 */

/** Characters Unicode folding leaves alone; only Latin letters are folded (so kana and Hangul keep their marks). */
export const FOLD_MAP: Readonly<Record<string, string>> = {
  ß: 'ss',
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ł: 'l',
  đ: 'd',
  ı: 'i',
  ð: 'd',
  þ: 'th',
  ς: 'σ',
};

/** One gender letter as the markers use it: m, w, f, d, x, h, v, n with an optional star. */
export const GENDER_LETTER = '[mwfdxhvn]\\*?';

/**
 * Work-mode and pay-basis words, as regex sources matched on word boundaries (`remote` is one, `remoteville` is not). In a bracket
 * group they go with the separators next to them and every OTHER word of the group stays (D10a-3):
 * "(Remote)" leaves nothing, "(Remote - Industrial Equipment)" leaves "industrial equipment".
 */
export const WORK_MODE_WORDS: readonly string[] = [
  'remote',
  'hybrid',
  'hybride',
  'on[ -]?site',
  'home[ -]?office',
  'telecommut(?:e|ing)',
  'teletravail',
  'a distance',
  'presencial',
  'remoto',
  'hibrido',
  'teilzeit',
  'vollzeit',
  'full[ -]?time',
  'part[ -]?time',
];

/**
 * Seniority and level words per language, ignored for matching (the title keeps them in the database). Folded form,
 * so `sénior` is `senior`. A seniority word never names a role: a title that is only this is empty. The closed grammar (G1) reads the
 * same table: a segment made only of these words is a rank, never a head (`Director, Product Design`). `chef` is NOT one (`Head Chef`);
 * `chef de` before a connector still is (`Chef de projet UX`).
 */
export const SENIORITY_WORDS_BY_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  en: ['senior', 'sr', 'junior', 'jr', 'lead', 'principal', 'staff', 'head', 'director', 'associate', 'mid', 'midlevel', 'entry', 'graduate', 'grad', 'intern', 'interns', 'internship', 'trainee', 'apprentice', 'i', 'ii', 'iii', 'iv'],
  de: ['werkstudent', 'werkstudentin', 'praktikant', 'praktikantin', 'praktikum', 'leiter', 'leiterin', 'teamleiter', 'teamleiterin', 'leitung'],
  fr: ['directeur', 'directrice', 'stagiaire', 'responsable'],
  nl: ['stagiair', 'hoofd'],
  es: ['practicante', 'becario', 'becaria', 'pasante', 'jefe', 'jefa', 'lider'],
  pt: ['estagiario', 'estagiaria', 'estagio'],
  it: ['tirocinante', 'tirocinio', 'responsabile'],
  pl: ['stazysta', 'praktykant'],
  sv: [],
};

/** Every seniority word of every language, once. */
export const SENIORITY_WORDS: readonly string[] = [...new Set(Object.values(SENIORITY_WORDS_BY_LANGUAGE).flat())];

/**
 * H2, the two tables of the closed grammar (`engine:grammar`). RANKS and JOB NOUNS are never mixed (principle 1): a word that is a job on its own
 * (`manager`, `program`, `contract`, `chief`, `officer`, `partner`, `consultant`, `engineer`, ...) is in NEITHER table, and a job head made of such
 * words (`Program Manager II, Design Systems`, `Contract Specialist, Product Design`) never reads as a sequence of allowed words.
 * Folded form, per language, data only; the engine reads the sets below.
 *
 * PRE: words allowed BEFORE the design phrase of the head (and as the only words of a head segment that precedes it, `Director, Product Design`):
 * the seniority table of every language (`SENIORITY_WORDS_BY_LANGUAGE`: ranks, `intern`, `trainee`, ...; `staff` apart), these extra ranks, employment types,
 * level numbers, connectors and modifiers. `manager`, `specialist` and every other job noun are NOT PRE words: `Manager, Design Systems` is held.
 */
export const HEAD_RANK_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['vp', 'svp', 'evp', 'avp', 'founding'],
  de: [],
  fr: [],
  nl: [],
  es: ['directora'],
  pt: ['diretor', 'diretora'],
  it: ['direttore', 'direttrice'],
  pl: ['dyrektor', 'dyrektorka'],
  sv: [],
};

/** Employment-type words (plain PRE words). `contract` is a conditional word (below), `stage` is not a word of the table (an English noun too). */
export const HEAD_EMPLOYMENT_WORDS: readonly string[] = ['freelance', 'temporary', 'interim', 'trainee', 'werkstudent', 'alternance', 'praktikum', 'internship', 'intern', 'graduate'];

/**
 * CONDITIONAL words: a rank or an employment type only DIRECTLY before the design phrase (`Staff Product Designer`, `Contract UX Researcher`), or
 * before another rank that is directly before it (`Staff Principal Product Designer`); anywhere else they are a job noun (`Chief of Staff`,
 * `Contract Specialist`, `Product Design Staff`, `Staff, Product Design`) and hold the title.
 */
export const HEAD_CONDITIONAL_WORDS: readonly string[] = ['staff', 'contract'];

/** Multi-word units (regex sources), allowed in PRE as a unit: `working student`, `new grad`, `vice president`; `entry level` is the unit of the seniority table. */
export const HEAD_PRE_PHRASES: readonly string[] = ['working student', 'new grad(?:uate)?', 'entry level', 'mid level', 'all levels?', 'vice president'];

/**
 * A specialist word fused to the connector of its language is a PRE unit only DIRECTLY before the design phrase (`Especialista en sistemas de diseño`,
 * `Specialist in Product Design`). A bare `specialist` before the phrase (`Contract Specialist, Product Design`, `Specialist, UX Research`) is held.
 */
export const HEAD_SPECIALIST_PHRASES: readonly string[] = ['specialist (?:in|for)', 'spezialist(?:in)? fur', 'specialiste en', 'especialista en', 'especialista em', 'specialista in', 'specialist inom'];

/** Roman numerals and digits a level may end with: `Product Designer II`, `UX Designer 3`. Any other number is an unknown word. */
export const HEAD_NUMBER_WORDS: readonly string[] = ['i', 'ii', 'iii', 'iv', 'v', '1', '2', '3'];

/** Connector words: they name nothing (`Head of`, `Chef de`, `Responsable de`). `for` is the Swedish `för` after folding. */
export const HEAD_CONNECTOR_WORDS: readonly string[] = ['of', 'de', 'del', 'della', 'der', 'di', 'du', 'des', 'van', 'von', 'vom', 'for', 'av', 'da', 'do'];

/**
 * Modifier words: the scope or the audience of the design work, never a job (`Senior Mobile Product Designer`, `AI Product Designer`,
 * `Growth Product Designer`). A small table, per language, only where a real design title needs it: a word of a design phrase
 * (`digital` in `Concepteur produit digital`) is allowed by the phrase itself and is not listed here for that reason.
 * NO job noun is here (`specialist` and `program` were: they are not modifiers, they are jobs). K2: allowed only directly before the phrase (or before a rank that is
 * directly before it), never after a connector, never after the phrase and never in a head segment that precedes the phrase's own.
 */
export const HEAD_MODIFIER_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['digital', 'mobile', 'web', 'ai', 'growth', 'core', 'platform'],
  de: ['digital', 'digitale', 'digitaler', 'mobile', 'mobil', 'web', 'ki'],
  fr: ['numerique', 'numeriques', 'digital', 'digitale', 'mobile', 'web', 'ia'],
  nl: ['digitale', 'digitaal', 'mobiele', 'web'],
  es: ['digital', 'digitales', 'movil', 'moviles', 'web', 'ia'],
  pt: ['digital', 'digitais', 'movel', 'web', 'ia'],
  it: ['digitale', 'digitali', 'mobile', 'web', 'ia'],
  pl: ['cyfrowy', 'cyfrowych', 'mobilny', 'mobilnych', 'web', 'ai'],
  sv: ['digital', 'digitala', 'digitalt', 'mobil', 'webb', 'ai'],
};

/**
 * POST-ONLY words: allowed AFTER the design phrase of the head (`Product Design Manager`, `Design Systems Specialist`, `Design Ops`), never before it.
 * The manager and specialist words of every language and `ops`: the only job-like words that ever follow a phrase. A phrase takes PRE and POST words
 * after it; a manager that PRECEDES the phrase (`Manager, Design Systems`, `Growth Manager, Product Design`) is held. `program`, `contract`, `chief`,
 * `officer`, `partner`, `consultant`, `coordinator`, `administrator`, `analyst`, `advisor`, `strategist`, `planner`, `executive`, `producer`,
 * `recruiter`, `buyer`, `engineer`, `developer` and `staff` as a noun are in NO table.
 */
export const HEAD_MANAGER_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['manager', 'managers'],
  de: ['manager', 'managerin', 'verantwortlicher', 'verantwortliche', 'geschaftsfuhrer', 'geschaftsfuhrerin'],
  fr: ['manager', 'manageuse'],
  nl: ['manager', 'verantwoordelijke'],
  es: ['gerente', 'gerentes', 'manager'],
  pt: ['gerente', 'gerentes', 'manager'],
  it: ['manager'],
  pl: ['kierownik', 'kierowniczka', 'manager'],
  sv: ['ansvarig', 'manager'],
};
export const HEAD_SPECIALIST_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['specialist'],
  de: ['spezialist', 'spezialistin'],
  fr: ['specialiste'],
  nl: ['specialist'],
  es: ['especialista'],
  pt: ['especialista'],
  it: ['specialista'],
  pl: ['specjalista'],
  sv: ['specialist'],
};
export const HEAD_OPS_WORDS: readonly string[] = ['ops'];

/** H2 PRE: every word allowed before the phrase, once. */
export const HEAD_PRE_WORDS: ReadonlySet<string> = new Set<string>([
  ...SENIORITY_WORDS.filter((word) => !HEAD_CONDITIONAL_WORDS.includes(word)),
  ...Object.values(HEAD_RANK_WORDS).flat(),
  ...HEAD_EMPLOYMENT_WORDS,
  ...HEAD_NUMBER_WORDS,
  ...HEAD_CONNECTOR_WORDS,
  ...Object.values(HEAD_MODIFIER_WORDS).flat(),
]);

/** H2 POST: every word allowed after the phrase, once: PRE plus the manager and specialist words and `ops`. */
export const HEAD_POST_WORDS: ReadonlySet<string> = new Set<string>([
  ...HEAD_PRE_WORDS,
  ...Object.values(HEAD_MANAGER_WORDS).flat(),
  ...Object.values(HEAD_SPECIALIST_WORDS).flat(),
  ...HEAD_OPS_WORDS,
]);

/**
 * H2 and K2, the tables the engine reads. RANK-ONLY words: the ranks, employment types and level numerals of PRE, with NO connector and NO modifier. They are
 * the only words of a head segment that precedes the segment of the phrase (`Director, Product Design`), and the rank a connector may follow (`Head of
 * Product Design`). A connector is allowed only DIRECTLY before the phrase and only after a rank; a modifier only directly before the phrase (or before a
 * rank that is directly before it), never after a connector, never after the phrase.
 */
export const HEAD_RANK_ONLY_WORDS: ReadonlySet<string> = new Set<string>([
  ...SENIORITY_WORDS.filter((word) => !HEAD_CONDITIONAL_WORDS.includes(word)),
  ...Object.values(HEAD_RANK_WORDS).flat(),
  ...HEAD_EMPLOYMENT_WORDS,
  ...HEAD_NUMBER_WORDS,
]);

/** K2 POST: the words allowed AFTER the phrase in its own segment: the ranks, the manager and specialist words and `ops`. No connector, no modifier. */
export const HEAD_POST_ONLY_WORDS: ReadonlySet<string> = new Set<string>([
  ...HEAD_RANK_ONLY_WORDS,
  ...Object.values(HEAD_MANAGER_WORDS).flat(),
  ...Object.values(HEAD_SPECIALIST_WORDS).flat(),
  ...HEAD_OPS_WORDS,
]);

/**
 * K1: JOB NOUNS, folded form, per language (whole words over the folded text: no wildcard prefix, an inflection that matters is listed, the discipline of
 * `rules/evidence.ts`). A tail segment (every segment AFTER the one that holds the design phrase) that holds one is `uncertain` (`engine:grammar`): a tail
 * is not free text for jobs (`UX Research - Program Manager`, `Product Design - Chief of Staff`). Never a rank, an employment type, a level or a design
 * word: the table is disjoint from PRE and POST (a test). The manager, specialist and lead words are in `TAIL_ADJACENT_WORDS`, not here. A domain or a
 * product name that is no job (`Trombones`, `FigJam`, `AI Models`) is not here: documented residual.
 */
export const JOB_NOUN_BASE_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['officer', 'partner', 'consultant', 'coordinator', 'administrator', 'analyst', 'advisor', 'strategist', 'planner', 'executive', 'producer', 'recruiter', 'buyer', 'engineer', 'developer', 'scientist', 'technician', 'nurse', 'teacher', 'chef', 'driver', 'clerk', 'accountant', 'lawyer', 'counsel', 'auditor', 'architect', 'controller', 'supervisor', 'representative', 'agent', 'program', 'programme', 'chief', 'assistant', 'secretary', 'mechanic', 'electrician', 'plumber', 'cook', 'welder', 'pharmacist', 'therapist', 'trainer', 'tester', 'operator', 'release', 'releases', 'solutions', 'project', 'projects'],
  de: ['einkaufer', 'krankenpfleger', 'techniker', 'mechaniker', 'klempner', 'schweisser', 'fahrer', 'koch', 'elektriker', 'buchhalter', 'berater', 'entwickler', 'ingenieur', 'sachbearbeiter', 'referent', 'koordinator', 'analyst', 'assistent', 'sekretar', 'anwalt', 'lehrer', 'arzt', 'verkaufer', 'kaufmann', 'programm', 'projekt', 'projekte'],
  es: ['comprador', 'enfermero', 'tecnico', 'mecanico', 'fontanero', 'soldador', 'conductor', 'cocinero', 'electricista', 'contable', 'consultor', 'desarrollador', 'ingeniero', 'analista', 'asesor', 'coordinador', 'administrador', 'abogado', 'programa', 'asistente', 'vendedor', 'profesor', 'medico', 'secretario', 'oficial', 'proyecto', 'proyectos'],
  fr: ['acheteur', 'infirmier', 'technicien', 'mecanicien', 'plombier', 'soudeur', 'chauffeur', 'cuisinier', 'electricien', 'comptable', 'consultant', 'developpeur', 'ingenieur', 'analyste', 'conseiller', 'coordinateur', 'administrateur', 'avocat', 'programme', 'chef', 'cheffe', 'assistant', 'vendeur', 'professeur', 'medecin', 'secretaire', 'charge', 'projet', 'projets'],
  nl: ['inkoper', 'verpleegkundige', 'technicus', 'monteur', 'loodgieter', 'lasser', 'kok', 'elektricien', 'boekhouder', 'adviseur', 'ontwikkelaar', 'ingenieur', 'analist', 'coordinator', 'beheerder', 'advocaat', 'programma', 'assistent', 'verkoper', 'docent', 'secretaris', 'medewerker', 'project', 'projecten'],
  pt: ['enfermeiro', 'mecanico', 'encanador', 'motorista', 'cozinheiro', 'eletricista', 'contabilista', 'desenvolvedor', 'engenheiro', 'assessor', 'coordenador', 'advogado', 'programa', 'assistente', 'vendedor', 'professor', 'medico', 'secretario', 'projeto', 'projetos'],
  it: ['acquirente', 'infermiere', 'tecnico', 'meccanico', 'idraulico', 'saldatore', 'autista', 'cuoco', 'elettricista', 'contabile', 'consulente', 'sviluppatore', 'ingegnere', 'analista', 'consigliere', 'coordinatore', 'amministratore', 'avvocato', 'programma', 'assistente', 'venditore', 'insegnante', 'medico', 'segretario', 'progetto', 'progetti'],
  pl: ['kupiec', 'pielegniarka', 'technik', 'mechanik', 'hydraulik', 'spawacz', 'kierowca', 'kucharz', 'elektryk', 'ksiegowa', 'konsultant', 'programista', 'inzynier', 'analityk', 'doradca', 'koordynator', 'administrator', 'prawnik', 'program', 'asystent', 'sprzedawca', 'nauczyciel', 'lekarz', 'sekretarka', 'projekt', 'projekty'],
  sv: ['inkopare', 'sjukskoterska', 'tekniker', 'mekaniker', 'rormokare', 'svetsare', 'forare', 'kock', 'elektriker', 'bokforare', 'konsult', 'utvecklare', 'ingenjor', 'analytiker', 'radgivare', 'koordinator', 'administrator', 'advokat', 'program', 'assistent', 'saljare', 'larare', 'lakare', 'sekreterare', 'projekt'],
};

/**
 * K6, M4: German masculine job nouns of `JOB_NOUN_BASE_WORDS` that take the feminine `-in` and the plural `-innen` (`Projektleiter`, `Projektleiterin`, `Projektleiterinnen`), folded form
 * (`Köchin` is `kochin`, `Ärztin` is `arztin`). `JOB_NOUN_WORDS` holds all three forms of each, explicitly: a test checks the table against an independent base list, and that EVERY
 * German person noun of the production table has both its `-in` and its `-innen` form (`Programmmanager`, `Programmmanagerin`, `Programmmanagerinnen`).
 */
export const JOB_NOUN_GERMAN_MASCULINE: readonly string[] = [
  'einkaufer', 'krankenpfleger', 'techniker', 'mechaniker', 'klempner', 'schweisser', 'fahrer', 'koch', 'elektriker', 'buchhalter', 'berater', 'entwickler', 'ingenieur', 'sachbearbeiter', 'referent',
  'koordinator', 'analyst', 'assistent', 'sekretar', 'anwalt', 'lehrer', 'arzt', 'verkaufer', 'projektleiter', 'projektmanager', 'programmmanager', 'lektor', 'korrektor', 'redakteur', 'merchandiser', 'editor',
];

/** K6: the feminine forms of the Romance, Dutch and Polish job nouns where they differ from the masculine one (folded form). `masculine` to `feminine`, per language. */
export const JOB_NOUN_FEMININE_FORMS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  es: { comprador: 'compradora', enfermero: 'enfermera', tecnico: 'tecnica', mecanico: 'mecanica', fontanero: 'fontanera', soldador: 'soldadora', conductor: 'conductora', cocinero: 'cocinera', consultor: 'consultora', desarrollador: 'desarrolladora', ingeniero: 'ingeniera', asesor: 'asesora', coordinador: 'coordinadora', administrador: 'administradora', abogado: 'abogada', vendedor: 'vendedora', profesor: 'profesora', medico: 'medica', secretario: 'secretaria', editor: 'editora', corrector: 'correctora', revisor: 'revisora' },
  pt: { enfermeiro: 'enfermeira', mecanico: 'mecanica', encanador: 'encanadora', cozinheiro: 'cozinheira', desenvolvedor: 'desenvolvedora', engenheiro: 'engenheira', assessor: 'assessora', coordenador: 'coordenadora', advogado: 'advogada', vendedor: 'vendedora', professor: 'professora', medico: 'medica', secretario: 'secretaria', editor: 'editora', revisor: 'revisora' },
  it: { infermiere: 'infermiera', tecnico: 'tecnica', meccanico: 'meccanica', idraulico: 'idraulica', saldatore: 'saldatrice', cuoco: 'cuoca', sviluppatore: 'sviluppatrice', ingegnere: 'ingegnera', consigliere: 'consigliera', coordinatore: 'coordinatrice', amministratore: 'amministratrice', avvocato: 'avvocata', venditore: 'venditrice', medico: 'medica', segretario: 'segretaria', redattore: 'redattrice', correttore: 'correttrice', editore: 'editrice' },
  fr: { acheteur: 'acheteuse', infirmier: 'infirmiere', technicien: 'technicienne', mecanicien: 'mecanicienne', plombier: 'plombiere', soudeur: 'soudeuse', chauffeur: 'chauffeuse', cuisinier: 'cuisiniere', electricien: 'electricienne', consultant: 'consultante', developpeur: 'developpeuse', ingenieur: 'ingenieure', conseiller: 'conseillere', coordinateur: 'coordinatrice', administrateur: 'administratrice', avocat: 'avocate', assistant: 'assistante', vendeur: 'vendeuse', professeur: 'professeure', charge: 'chargee', correcteur: 'correctrice' },
  nl: { secretaris: 'secretaresse', medewerker: 'medewerkster', verkoper: 'verkoopster' },
  pl: { kucharz: 'kucharka', konsultant: 'konsultantka', programista: 'programistka', inzynier: 'inzynierka', analityk: 'analityczka', doradca: 'doradczyni', koordynator: 'koordynatorka', administrator: 'administratorka', prawnik: 'prawniczka', asystent: 'asystentka', sprzedawca: 'sprzedawczyni', nauczyciel: 'nauczycielka', lekarz: 'lekarka', redaktor: 'redaktorka', korektor: 'korektorka' },
};

/**
 * K6 and K4: job nouns the first lists lacked, folded form: the compound forms and the editorial, merchandising and transcription jobs the Checker found open
 * (`Product Design - Copy Editor`, `UX-Design - Projektleiterin`, `UX-ontwerp - Programmamanager`, `UX-designer - Projektledare`, `Product Design - VP of Merchandising`, `Lead UX
 * Research Transcriptionist`), and the nine-language equivalents of a copy editor (`lektor`, `correcteur`, `redattore`, `eindredacteur`, `redaktor`, ...). `leiter` and `leiterin` are
 * RANKS (`SENIORITY_WORDS_BY_LANGUAGE`), so they stay out of this table: a rank is never a noun (`Projektleiter` is one word and is a noun). No wildcard: every form is a whole word.
 */
export const JOB_NOUN_EXTRA_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['editor', 'editors', 'merchandiser', 'merchandisers', 'merchandising', 'transcriptionist', 'transcriptionists'],
  de: ['kauffrau', 'kauffrauen', 'merchandising', 'projektmanagement'],
  es: ['editor', 'editora', 'corrector', 'revisor', 'merchandiser', 'merchandising', 'transcriptor', 'transcriptora'],
  fr: ['merchandiser', 'merchandising', 'transcripteur', 'transcriptrice', 'editeur', 'editrice', 'correcteur'],
  nl: ['programmamanager', 'projectmanager', 'projectleider', 'projectleidster', 'eindredacteur', 'corrector', 'merchandiser', 'merchandising'],
  pt: ['editor', 'revisor', 'merchandiser', 'merchandising', 'transcritor', 'transcritora'],
  it: ['editor', 'editore', 'redattore', 'correttore', 'merchandiser', 'merchandising', 'trascrittore', 'trascrittrice'],
  pl: ['redaktor', 'korektor', 'merchandiser', 'merchandising', 'transkrybent', 'transkrybentka'],
  sv: ['projektledare', 'programledare', 'redaktor', 'korrekturlasare', 'merchandiser', 'merchandising', 'transkriberare'],
};

const unique = (words: readonly string[]): string[] => [...new Set(words)];
const GERMAN_FEMININE = JOB_NOUN_GERMAN_MASCULINE.flatMap((word) => [`${word}in`, `${word}innen`]);

/**
 * K1, K4, K6: the production table of job nouns, per language: the base lists, the German `-in` and `-innen` forms, the Romance, Dutch and Polish feminine forms and the
 * extras. A plain, explicit table of whole words, the same for every reader (`TAIL_JOB_WORDS` flattens it).
 */
export const JOB_NOUN_WORDS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.keys(JOB_NOUN_BASE_WORDS).map((language) => [
    language,
    unique([
      ...JOB_NOUN_BASE_WORDS[language],
      ...(language === 'de' ? [...JOB_NOUN_GERMAN_MASCULINE, ...GERMAN_FEMININE] : []),
      ...Object.values(JOB_NOUN_FEMININE_FORMS[language] ?? {}),
      ...(JOB_NOUN_EXTRA_WORDS[language] ?? []),
    ]),
  ]),
);

/**
 * K4: AGENT NOUNS, folded form, per language: the words that name the PERSON who does a design or research job (`designer`, `researcher`, `writer`, `gestalter`, `ontwerper`,
 * `concepteur`, `projektant`, `progettista`, `investigador`, `chercheur`, `forskare`, ...), every inflection and every compound the include rows use as a whole word (`uxdesigner`,
 * `produktdesigner`, `serviceontwerper`, `nutzerforscher`). A head that holds one is a JOB head (`Product Designer, Growth`); a head without one is a bare DISCIPLINE (`Product Design`,
 * `UX Research`, `Design Systems`) and the segment after it must be a job (K4). A test generates the check that every include row either has an agent noun or is declared a
 * team phrase (`TEAM_PHRASE_ROWS`). No wildcard.
 */
export const AGENT_NOUN_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['designer', 'designers', 'researcher', 'researchers', 'writer', 'writers', 'architect', 'architects', 'strategist', 'strategists', 'tester', 'testers', 'copywriter', 'copywriters', 'uxdesigner', 'uidesigner', 'webdesigner', 'productdesigner', 'contentdesigner', 'servicedesigner', 'uxresearcher', 'uxwriter', 'screendesigner'],
  de: ['designer', 'designerin', 'designerinnen', 'designern', 'gestalter', 'gestalterin', 'gestalterinnen', 'forscher', 'forscherin', 'forscherinnen', 'nutzerforscher', 'nutzerforscherin', 'researcher', 'researcherin', 'writer', 'writerin', 'texter', 'texterin', 'architekt', 'architektin', 'strategist', 'strategistin', 'produktdesigner', 'produktdesignerin', 'webdesigner', 'webdesignerin', 'screendesigner', 'interaktionsdesigner', 'interaktionsdesignerin', 'servicedesigner', 'servicedesignerin', 'contentdesigner', 'contentdesignerin', 'uxdesigner', 'uxdesignerin'],
  es: ['disenador', 'disenadora', 'disenadores', 'disenadoras', 'investigador', 'investigadora', 'investigadores', 'investigadoras', 'redactor', 'redactora', 'redactores', 'redactoras', 'arquitecto', 'arquitecta', 'estratega', 'designer', 'designers', 'researcher', 'writer', 'tester'],
  fr: ['concepteur', 'concepteurs', 'conceptrice', 'conceptrices', 'designer', 'designers', 'designeuse', 'designeuses', 'chercheur', 'chercheurs', 'chercheuse', 'chercheuses', 'redactrice', 'architecte', 'strategiste', 'researcher', 'writer', 'testeur', 'testeuse'],
  nl: ['ontwerper', 'ontwerpers', 'ontwerpster', 'vormgever', 'vormgevers', 'vormgeefster', 'onderzoeker', 'onderzoekers', 'onderzoekster', 'tekstschrijver', 'tekstschrijvers', 'architect', 'strateeg', 'designer', 'designers', 'productontwerper', 'interactieontwerper', 'interfaceontwerper', 'serviceontwerper', 'dienstenontwerper', 'gebruikersonderzoeker', 'researcher', 'writer'],
  pt: ['designer', 'designers', 'pesquisador', 'pesquisadora', 'pesquisadores', 'pesquisadoras', 'investigador', 'investigadora', 'investigadores', 'investigadoras', 'redator', 'redatora', 'redatores', 'arquiteto', 'arquiteta', 'estrategista', 'researcher', 'writer'],
  it: ['designer', 'designers', 'progettista', 'progettisti', 'ricercatore', 'ricercatrice', 'ricercatori', 'ricercatrici', 'architetto', 'strategist', 'copywriter', 'researcher', 'writer'],
  pl: ['projektant', 'projektantka', 'projektanci', 'projektantki', 'badacz', 'badaczka', 'badacze', 'designer', 'designerka', 'researcher', 'writer', 'architekt', 'strateg'],
  sv: ['formgivare', 'designer', 'designers', 'forskare', 'anvandarforskare', 'skribent', 'textforfattare', 'innehallsdesigner', 'interaktionsdesigner', 'tjanstedesigner', 'produktdesigner', 'arkitekt', 'strateg', 'researcher', 'writer'],
};

/** K4: every agent noun of every language, once. */
export const AGENT_NOUNS: ReadonlySet<string> = new Set<string>(Object.values(AGENT_NOUN_WORDS).flat());

/**
 * K4: the include rows that name a bare DISCIPLINE or TEAM (`Product Design`, `UX Research`, `Design Systems`, `Service Design`): no agent noun in any title the row matches. Every
 * other include row has an agent noun (`designer`, `researcher`, `writer`, ...), which a test generates from the rows' own `yes` titles.
 */
export const TEAM_PHRASE_ROWS: readonly string[] = [
  'en-product-alias-0',
  'en-uxui-alias-0',
  'en-uxui-alias-1',
  'en-uxui-alias-2',
  'en-uxui-alias-7',
  'en-interaction-alias-0',
  'en-research-alias-0',
  'en-research-alias-2',
  'en-content-alias-0',
  'en-content-alias-2',
  'en-systems-alias-0',
  'en-systems-alias-1',
  'en-service-alias-0',
  'en-ops-alias-0',
  'en-ops-alias-1',
  'en-uxui-ux-and-ui',
  'en-interaction-ixd',
  'en-systems-designsystems',
  'en-ops-design-operations',
  'en-ops-design-ops',
  'es-systems-sistemas-de-diseno',
  'es-ops-operaciones-de-diseno',
  'de-systems-design-systeme',
  'fr-systems-systeme-de-design',
  'nl-systems-design-systemen',
  'pt-systems-sistemas-de-design',
  'it-systems-sistemi-di-design',
  'sv-systems-designsystem',
];

/**
 * K4: the location and region markers that may stand in the segment after a bare discipline (`Product Design - EMEA`, `UX Research (EU)`). A closed list of regions, never cities: a
 * city or a country is an unknown word and holds the title.
 */
export const LOCATION_MARKER_WORDS: readonly string[] = ['emea', 'apac', 'latam', 'dach', 'eu', 'us', 'usa', 'uk', 'europe', 'europa', 'global', 'worldwide', 'anywhere', 'nordics', 'benelux', 'americas'];

/**
 * K1 exceptions, explicit: the lead, head, director, manager and specialist words are jobs in a tail too (`Product Designer, Head of Sales`,
 * `UX Research - Program Manager`), except DIRECTLY ADJACENT to a design phrase of their own segment (`Principal Product Designer, Design Systems Lead`,
 * `Product Designer, Design Systems Specialist`). Rank words in general (senior, principal, staff, ...) are not nouns and are free in a tail.
 */
export const TAIL_ADJACENT_WORDS: readonly string[] = [
  'lead',
  'head',
  'director',
  ...Object.values(HEAD_MANAGER_WORDS).flat(),
  ...Object.values(HEAD_SPECIALIST_WORDS).flat(),
];

/**
 * K1 exemption, the same one as the exclude row `en-x-assistant` (R2, G2): `assistant` is a product DOMAIN, not a job, when a qualifier word comes directly
 * before it in the tail (`Product Designer, AI Assistant`, `Product Designer - Voice Assistant`). Noun to the qualifiers that exempt it; no other noun has one.
 */
export const TAIL_DOMAIN_QUALIFIERS: Readonly<Record<string, readonly string[]>> = {
  assistant: ['ai', 'voice', 'virtual', 'smart', 'digital'],
};

/** K1: every word that holds a tail (the nouns, and the adjacency words anywhere but next to a design phrase). */
export const TAIL_JOB_WORDS: ReadonlySet<string> = new Set<string>([...Object.values(JOB_NOUN_WORDS).flat(), ...TAIL_ADJACENT_WORDS]);

/** Multi-word seniority phrases, removed before the single words: "Head of Design" becomes "design". Regex sources. */
export const SENIORITY_PHRASES: readonly string[] = [
  '(?:head|director|vp|vice president|chief)\\s+of',
  'new\\s+grad(?:uate)?',
  'entry\\s+level',
  'all\\s+levels?',
  'mid\\s+level',
  '(?:directeur|directrice|responsable|chef|cheffe|jefe|jefa|responsabile|lider|leiter|leiterin|hoofd)\\s+(?:de|du|des|d\'|di|del|della|von|vom|fur|voor|do|da|van)',
];

/**
 * A title that is only one of these (once seniority words and punctuation are gone) is "Designer-like":
 * a department or team may then name the role (decision 4). Folded forms, one word each.
 */
export const BARE_DESIGNER_WORDS: readonly string[] = [
  'designer',
  'designers',
  'designerin',
  'designerinnen',
  'designern',
  'designeuse',
  'disenador',
  'disenadora',
  'disenadores',
  'disenadoras',
  'gestalter',
  'gestalterin',
  'gestalterinnen',
  'ontwerper',
  'ontwerpers',
  'vormgever',
  'projektant',
  'projektantka',
  'formgivare',
  'progettista',
  'progettisti',
  'concepteur',
  'concepteurs',
  'conceptrice',
  'conceptrices',
];

/**
 * M2: the agent nouns that may stand ALONE in the JOB segment after a bare discipline (K4): the DESIGNER family only (`UX Research - Designer`, `Product Design - Gestalterin`). Bare
 * `researcher`, `writer`, `copywriter`, `texter`, `redactor`, `architect`, `strategist`, `tester` and their inflections in every language are NOT here: a bare one is an ambiguous row or no row
 * (`copywriter` is an alias the rules demote, a bare `researcher` is also an AI or market researcher), so `UX Research - Copywriter` is held. A researcher or a writer that IS a design role
 * (`UX Researcher`, `UX Writer`, `Content Designer`) is allowed by the include row that covers its words, not by this table. A subset of `AGENT_NOUN_WORDS` (a test).
 */
export const JOB_SEGMENT_AGENT_NOUN_WORDS: Readonly<Record<string, readonly string[]>> = {
  en: ['designer', 'designers', 'uxdesigner', 'uidesigner', 'webdesigner', 'productdesigner', 'contentdesigner', 'servicedesigner', 'screendesigner'],
  de: ['designer', 'designerin', 'designerinnen', 'designern', 'gestalter', 'gestalterin', 'gestalterinnen', 'produktdesigner', 'produktdesignerin', 'webdesigner', 'webdesignerin', 'screendesigner', 'interaktionsdesigner', 'interaktionsdesignerin', 'servicedesigner', 'servicedesignerin', 'contentdesigner', 'contentdesignerin', 'uxdesigner', 'uxdesignerin'],
  es: ['disenador', 'disenadora', 'disenadores', 'disenadoras', 'designer', 'designers'],
  fr: ['concepteur', 'concepteurs', 'conceptrice', 'conceptrices', 'designer', 'designers', 'designeuse', 'designeuses'],
  nl: ['ontwerper', 'ontwerpers', 'ontwerpster', 'vormgever', 'vormgevers', 'vormgeefster', 'designer', 'designers', 'productontwerper', 'interactieontwerper', 'interfaceontwerper', 'serviceontwerper', 'dienstenontwerper'],
  pt: ['designer', 'designers'],
  it: ['designer', 'designers', 'progettista', 'progettisti'],
  pl: ['projektant', 'projektantka', 'projektanci', 'projektantki', 'designer', 'designerka'],
  sv: ['formgivare', 'designer', 'designers', 'innehallsdesigner', 'interaktionsdesigner', 'tjanstedesigner', 'produktdesigner'],
};

/**
 * M3, the tables the engine READS (`classify.ts` keeps none of its own): every derived set and every tokeniser lives here, exported, so the digest holds it by name and a test fails when a table
 * is added anywhere in the engine without being exported (`tables.test.ts`). Each is derived from the exported tables above: the digest holds both.
 */
/** The bare designer words (a department or team may then name the role). */
export const BARE_DESIGNER_SET: ReadonlySet<string> = new Set<string>(BARE_DESIGNER_WORDS);
/** `staff` and `contract`: a rank only directly before the phrase. */
export const HEAD_CONDITIONAL_SET: ReadonlySet<string> = new Set<string>(HEAD_CONDITIONAL_WORDS);
/** The connector words as a set. */
export const HEAD_CONNECTOR_SET: ReadonlySet<string> = new Set<string>(HEAD_CONNECTOR_WORDS);
/** Every modifier word of every language, once. */
export const HEAD_MODIFIER_SET: ReadonlySet<string> = new Set<string>(Object.values(HEAD_MODIFIER_WORDS).flat());
/** The lead, head, director, manager and specialist words of a tail, as a set. */
export const TAIL_ADJACENT_SET: ReadonlySet<string> = new Set<string>(TAIL_ADJACENT_WORDS);
/** The region markers as a set. */
export const LOCATION_MARKER_SET: ReadonlySet<string> = new Set<string>(LOCATION_MARKER_WORDS);
/** M2: the agent nouns allowed alone in the job segment (the designer family), once. */
export const JOB_SEGMENT_AGENT_NOUNS: ReadonlySet<string> = new Set<string>(Object.values(JOB_SEGMENT_AGENT_NOUN_WORDS).flat());
/**
 * K4: the words (besides design words of an include row, neutral words and numerals) that may stand in the JOB segment after a bare discipline: ranks and employment types, manager and
 * specialist words, `ops`, the designer agent nouns (M2), connectors and region markers. Everything else makes the title `uncertain`.
 */
export const JOB_SEGMENT_WORDS: ReadonlySet<string> = new Set<string>([...HEAD_POST_ONLY_WORDS, ...JOB_SEGMENT_AGENT_NOUNS, ...HEAD_CONNECTOR_WORDS, ...LOCATION_MARKER_WORDS]);
/** A numeral (a level, a year) in a job segment or a region segment. */
export const NUMERAL_WORD: RegExp = /^[0-9]+$/u;
/** The words of a segment (letters and digits), for the grammar. A global regex used only through `matchAll`, which clones it. */
export const WORD_TOKEN: RegExp = /[\p{L}\p{N}]+/gu;
/** The English generic ambiguous rows that may sit next to a design stem of an unlisted language without taking its protection away (G4). */
export const GENERIC_DESIGN_ROWS: readonly string[] = ['en-a-design', 'en-a-designer'];
