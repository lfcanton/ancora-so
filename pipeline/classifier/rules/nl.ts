/** Dutch rules (row D10a). `productontwerper` is AMBIGUOUS on purpose: in Dutch it is mostly a physical-product designer. */
import { amb, exc, inc, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const ONT = 'ontwerp(?:er|ers)?';
const DSG = 'design(?:er|ers)?';

export const NL_RULES: readonly RuleRow[] = [
  inc('nl', 'product', 'digitale-productontwerper', `digita(?:al|le) product ?${ONT}`, ['Digitale productontwerper', 'Digitaal product ontwerper']),
  inc('nl', 'uxui', 'ux-ontwerper', `${UXUI} ?(?:${ONT}|${DSG})|gebruikers ?ervaring ?${ONT}|interface ?${ONT}`, ['UX-ontwerper', 'UI/UX ontwerper', 'Gebruikerservaring ontwerper', 'Interfaceontwerper']),
  inc('nl', 'interaction', 'interactieontwerper', `interactie ?(?:${ONT}|${DSG})`, ['Interactieontwerper', 'Interactie designer']),
  inc('nl', 'research', 'gebruikersonderzoeker', 'gebruikers ?onderzoek(?:er|ers)?|(?:ux|user) ?onderzoek(?:er|ers)?', ['Gebruikersonderzoeker', 'UX-onderzoeker', 'Gebruikersonderzoek specialist']),
  inc('nl', 'content', 'content-ontwerper', `content ?${ONT}|ux ?(?:tekstschrijvers?|writers?)`, ['Content ontwerper', 'UX-tekstschrijver']),
  inc('nl', 'systems', 'design-systemen', 'design ?systee?m(?:en)?', ['Design systemen specialist', 'Designsysteem beheerder']),
  inc('nl', 'service', 'serviceontwerper', `service ?${ONT}|dienst(?:en)? ?${ONT}`, ['Serviceontwerper', 'Dienstenontwerper']),

  amb('nl', 'ontwerper', ONT, ['Ontwerper', 'Senior ontwerpers']),
  amb('nl', 'productontwerper', 'productontwerp(?:er|ers)?', ['Productontwerper'], { note: 'mostly physical products in Dutch', phrase: 'product' }),
  amb('nl', 'vormgever', 'vormgevers?|vormgeefsters?', ['Vormgever', 'Vormgeefster']),
  amb('nl', 'creatief', 'creatie(?:f|ve)', ['Creatief Directeur', 'Creatieve Lead']),
  amb('nl', 'onderzoeker', 'onderzoek(?:er|ers|ster)', ['Onderzoeker', 'Onderzoekster']),
  amb('nl', 'tekstschrijver', 'tekstschrijvers?', ['Tekstschrijver']),

  exc('nl', 'engineering', 'ontwikkelaar', `${WORD}ontwikkelaar${WORD}|ingenieurs?|programmeurs?`, ['Software ontwikkelaar', 'Werktuigbouwkundig ingenieur', 'Webontwikkelaar', 'Programmeur'], { no: ['Ontwikkeling'] }),
  exc('nl', 'sales', 'verkoop', `${WORD}verkoop${WORD}|verkoper${WORD}|account ?manager${WORD}|commercieel${WORD}|commerciele?${WORD}`, ['Verkoopmedewerker', 'Accountmanager', 'Commercieel medewerker'], { no: ['Verkopen'] }),
  exc('nl', 'marketing', 'marketing', `${WORD}marketing${WORD}|${WORD}marketeers?|communicatie${WORD}|social media`, ['Marketing Manager', 'Communicatiemedewerker', 'Contentmarketeer'], { no: ['Marktplaats'] }),
  exc('nl', 'recruiting', 'recruiter', `werving${WORD}`, ['Wervingsspecialist', 'Wervingsmedewerker'], { no: ['Wervelwind'] }),
  exc('nl', 'graphic', 'grafisch', `${WORD}grafisch${WORD}`, ['Grafisch ontwerper', 'Grafisch vormgever'], { no: ['Grafiek'] }),
  exc('nl', 'brand', 'merk', `merk${WORD}`, ['Merkmanager', 'Merkontwerper'], { no: ['Mark'] }),
  exc('nl', 'motion-art', 'animatie', `animati${WORD}|videograaf${WORD}|illustrat${WORD}|fotograa?f${WORD}`, ['Animatieontwerper', 'Illustrator', 'Videograaf', 'Fotograaf'], { no: ['Emotion'] }),
  exc('nl', 'physical', 'industrieel', `industrieel${WORD}|interieur${WORD}|mode|modeontwerp${WORD}|textiel${WORD}|werktuigbouw${WORD}|elektro${WORD}|mechanisch${WORD}|tekenaar${WORD}|constructeur${WORD}|meubel${WORD}|verpakking${WORD}`, ['Industrieel ontwerper', 'Interieurontwerper', 'Modeontwerper', 'Technisch tekenaar'], { no: ['Moderator'] }),
  exc('nl', 'admin', 'boekhouder', `boekhoud${WORD}|accountant${WORD}|financ${WORD}|juridisch${WORD}|jurist${WORD}|administrati${WORD}`, ['Boekhouder', 'Assistent accountant', 'Financieel medewerker', 'Juridisch adviseur'], { no: ['Hrisit'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('nl', 'engineering', 'software', `${WORD}software${WORD}`, ["Softwarearchitect", "Software Lead"], { no: ["Hardwarefan Lead"] }),
  exc('nl', 'quality', 'kwaliteit', `${WORD}kwaliteit${WORD}|(?<!usability )testers?|testmanager${WORD}|testautomat${WORD}|qa`, ["Kwaliteitsmedewerker UX", "Software tester", "QA specialist"], { no: ["Usability tester", "Qatar Lead"] }),
  exc('nl', 'analytics', 'business-intelligence', `bi ?analist${WORD}|data ?analist${WORD}|business ?analist${WORD}`, ["BI analist", "Data analist", "Business analist"], { no: ["Analisten Lead"] }),
  exc('nl', 'people', 'talent', `talent${WORD}|personeel${WORD}|people ?operations`, ["Talent acquisition partner", "Medewerker personeelszaken"], { no: ["Talk Designer"] }),
  exc('nl', 'assistant', 'assistent', `assistent${WORD}|secretaresse|team ?coordinator${WORD}`, ["Assistent productontwerper", "Teamcoördinator productontwerp"], { no: ["Assist Designer"] }),
  exc('nl', 'customer', 'klantenservice', `klant(?:en)?(?:service|ondersteuning|succes|contact)${WORD}`, ["Klantenservice medewerker, UX", "Klantsucces manager"], { no: ["Klantvriendelijk Lead"] }),
  exc('nl', 'education', 'docent', `docent${WORD}|leraar|lerares|trainer${WORD}|instructeur${WORD}|opleider${WORD}|professor${WORD}|cursus${WORD}|workshop${WORD}|bootcamp|mentor${WORD}`, ["Docent UX/UI", "Trainer service design", "Workshopbegeleider", "Mentor UX"], { no: ["Curs Designer"] }),
  exc('nl', 'study', 'proefpersoon', `proefpersoon${WORD}|deelnemer${WORD}|medisch${WORD}|klinisch${WORD}`, ["Proefpersoon UX onderzoek", "Deelnemer gebruikersonderzoek"], { no: ["Deelname Lead"] }),
  exc('nl', 'records', 'documentbeheer', `documentbeheer${WORD}|archivaris${WORD}`, ["Informatiearchitect, Documentbeheer", "Archivaris"], { no: ["Beheerder Lead"] }),
  exc('nl', 'physical-evidence', 'fysiek-bewijs', `${WORD}(?:fysiek|huishoud|hydrauli|pneumat|keuken|metaalbewerking|gereedschap|verlichting|armatuur|kunststof|spuitgiet|fiets|meubel|meubilair)${WORD}|cnc|frezen|lassen|lasser${WORD}|laswerk|assemblage|(?<!(?:ui|ux|design|systeem) )componenten${NOT_UI_AFTER}|plaatwerk|machines?|kranen|kraan`, ["Productontwerper fysiek", "Productontwerper - Keukens", "Productontwerper CNC frezen", "Productontwerper - Verlichting", "Productontwerper - Plaatwerk", "Productontwerper – Fietsen", "Productontwerper - Meubels", "Productontwerper - Machines", "Productontwerper - Kranen"], { no: ["Fysio Designer"] }),
];
