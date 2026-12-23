/** German rules (row D10a). Gender markers (`(m/w/d)`, `:in`, `*in`) are gone before matching; `-in` and `-innen` stay in the word. */
import { amb, exc, inc, productPhraseRows, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

/** `designer`, `designerin`, `designerinnen`, `designern` and the bare stem `design`. */
const DSG = 'design(?:er(?:in(?:nen)?|n)?)?';

export const DE_RULES: readonly RuleRow[] = [
  ...productPhraseRows('de', 'product', 'produktdesigner', `produkt ?${DSG}`, ['Produktdesigner (m/w/d)', 'Produktdesignerin', 'Produkt-Designer', 'Produktdesign Lead'], ['Produktdesigner UX', 'Produktdesigner Digital', 'UX/UI Produktdesigner', 'Digitaler Produktdesigner (m/w/d)']),
  inc('de', 'uxui', 'ux-designer', `${UXUI} ?${DSG}`, ['UX-Designerin', 'UI/UX Designer:in', 'UX Design Lead']),
  inc('de', 'uxui', 'interface-designer', `(?:interface|screen) ?${DSG}`, ['Interface Designer (m/w/d)', 'Screendesigner'], { loose: true }),
  inc('de', 'interaction', 'interaktionsdesigner', `interaktions ?${DSG}|interaction ?design(?:erin(?:nen)?|ern)`, ['Interaktionsdesigner', 'Interaction Designerin']),
  inc('de', 'research', 'nutzerforscher', `(?:ux|user) ?research(?:er(?:in(?:nen)?|n)?)?|nutzer(?:innen)?forsch(?:er|erin|erinnen|ung)|anwender ?forsch${WORD}`, ['UX-Researcherin', 'Nutzerforscher', 'User Researcher (m/w/d)', 'Nutzerforschung Lead']),
  inc('de', 'content', 'content-designerin', `content ?${DSG}|ux ?(?:writer|texter|writing)(?:in(?:nen)?)?`, ['Content Designerin', 'UX-Texter (m/w/d)', 'UX Writerin']),
  inc('de', 'systems', 'design-systeme', 'design ?systeme', ['Design-Systeme', 'Designsysteme Manager'], { no: ['Design Systems'] }),
  inc('de', 'service', 'service-designer', `service ?${DSG}`, ['Service-Designer', 'Servicedesignerin']),

  amb('de', 'designerin', 'designer(?:in|innen|n)', ['Designerin', 'Designerinnen']),
  amb('de', 'gestalter', 'gestalter(?:in|innen)?', ['Gestalter (m/w/d)', 'Gestalterin']),
  amb('de', 'webdesigner', `web ?${DSG}`, ['Webdesigner', 'Web-Designerin']),
  amb('de', 'kreativ', 'kreativ(?:e[rn]?)?', ['Kreativer (m/w/d)', 'Kreative Leitung']),
  amb('de', 'forscher', 'forscher(?:in|innen)?', ['Forscher', 'Forscherin']),
  amb('de', 'texter', 'texter(?:in|innen)?', ['Texter (m/w/d)', 'Texterin']),

  exc('de', 'engineering', 'entwickler', `${WORD}entwickl${WORD}|${WORD}ingenieur${WORD}|${WORD}programmier${WORD}`, ['Softwareentwickler (m/w/d)', 'Entwicklungsingenieur', 'Backend-Entwicklerin', 'Softwareentwicklerin'], { no: ['Verwicklung'] }),
  exc('de', 'sales', 'vertrieb', `${WORD}vertrieb${WORD}|${WORD}verkauf${WORD}|${WORD}verkaufer${WORD}|kundenberat${WORD}`, ['Vertriebsmitarbeiter (m/w/d)', 'Verkaufsleiter', 'Kundenberaterin'], { no: ['Ankaufsdesigner'] }),
  exc('de', 'marketing', 'marketing', `${WORD}marketing${WORD}|${WORD}kommunikation${WORD}`, ['Marketing Manager', 'Online-Marketing-Spezialist', 'Kommunikationsmanagerin'], { no: ['Marktplatz Designer'] }),
  exc('de', 'recruiting', 'recruiter', `${WORD}recruit${WORD}|personalreferent${WORD}|personalberat${WORD}|talent acquisition`, ['Recruiter (m/w/d)', 'Personalreferentin'], { no: ['Rekrut'] }),
  exc('de', 'graphic', 'grafik', `${WORD}grafik${WORD}|mediengestalt${WORD}|kommunikationsdesign${WORD}|${WORD}grafisch${WORD}`, ['Grafikdesigner', 'Mediengestalter Digital und Print', 'Grafiker'], { no: ['Graf Designer'] }),
  exc('de', 'brand', 'marke', `${WORD}brand${WORD}|marken${WORD}|markendesign${WORD}`, ['Brand Manager', 'Markenmanagerin', 'Markendesigner'], { no: ['Markt Designer'] }),
  exc('de', 'motion-art', 'animation', `${WORD}animation${WORD}|video${WORD}|illustrat${WORD}|${WORD}fotograf${WORD}`, ['Animationsdesigner', 'Videoproduzent', 'Illustratorin', 'Fotograf'], { no: ['Emotion Designer'] }),
  exc('de', 'physical', 'industrie', `${WORD}industrie${WORD}|innenarchitekt${WORD}|innenraum${WORD}|mode|modedesign${WORD}|textil${WORD}|schmuck${WORD}|mobel${WORD}|verpackung${WORD}|maschinenbau${WORD}|elektro${WORD}|${WORD}mechanik${WORD}|architekt${WORD}|${WORD}automobil${WORD}`, ['Industriedesigner', 'Innenarchitektin', 'Modedesignerin', 'Möbeldesigner', 'Maschinenbautechniker'], { no: ['Modern Designer'] }),
  exc('de', 'game', 'spiel', `${WORD}spiel${WORD}|game${WORD}`, ['Spieleentwickler', 'Game Designer'], { no: ['Gamma Designer'] }),
  exc('de', 'admin', 'buchhaltung', `buchhalt${WORD}|${WORD}finanz${WORD}|jurist${WORD}|${WORD}sachbearbeit${WORD}|${WORD}controll${WORD}|personalsachbearbeit${WORD}`, ['Buchhalter (m/w/d)', 'Finanzbuchhalterin', 'Sachbearbeiter', 'Controller'], { no: ['Hrvatska Designer'] }),
  exc('de', 'product-management', 'produktmanager', `product manager|product owner|produktmanag${WORD}|produktverantwortlich${WORD}|produkt ?owner`, ['Produktmanager (m/w/d)', 'Product Owner', 'Produktverantwortliche'], { no: ['Produktdesigner'] }),
  exc('de', 'science', 'marktforschung', `wissenschaftl${WORD}|data scientist|datenanalyst${WORD}|data engineer|marktforsch${WORD}|meinungsforsch${WORD}`, ['Marktforscher (m/w/d)', 'Wissenschaftlicher Mitarbeiter', 'Data Scientist'], { no: ['Nutzerforscher'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('de', 'engineering', 'software', `${WORD}software${WORD}`, ["Softwarearchitekt", "Software Lead"], { no: ["Hardwarefreund Lead"] }),
  exc('de', 'quality', 'qualitaetssicherung', `${WORD}qualitatssicher${WORD}|${WORD}qualitatsmanag${WORD}|${WORD}qualitatskontroll${WORD}|qa|(?<!usability )tester(?:in|innen)?|testautomat${WORD}`, ["Qualitätssicherung Specialist (m/w/d), UX/UI", "QA Engineer", "Tester (m/w/d)", "Testautomatisierung"], { no: ["Usability Tester", "Qatar Lead"] }),
  exc('de', 'analytics', 'business-intelligence', `bi ?analyst${WORD}|business ?analyst${WORD}`, ["BI Analyst (m/w/d)", "Business Analyst (m/w/d)"], { no: ["Biologe Lead"] }),
  exc('de', 'people', 'talent', `talent${WORD}|personalabteilung|personalwesen|personalmanag${WORD}|personalentwickl${WORD}|people ?operations`, ["Talent Manager (m/w/d)", "Personalentwicklung"], { no: ["Talk Designer"] }),
  exc('de', 'assistant', 'assistenz', `assistent${WORD}|assistenz${WORD}|sekretar${WORD}|team ?koordinat${WORD}`, ["Assistent der Geschäftsführung", "Assistenz Produktdesign", "Teamkoordinatorin"], { no: ["Assistierend"] }),
  exc('de', 'customer', 'kundenservice', `kunden(?:service|betreuung|support|erfolg)${WORD}|kundendienst${WORD}`, ["Kundenservice Manager (m/w/d)", "Kundenbetreuung UX"], { no: ["Kundenfreundlich Lead"] }),
  exc('de', 'education', 'dozent', `dozent${WORD}|lehrer${WORD}|lehrkraft|ausbilder${WORD}|trainer${WORD}|professor${WORD}|kurs(?:e|en)?|kursleit${WORD}|schulung${WORD}|workshop${WORD}|bootcamp|mentor${WORD}`, ["Dozent UX/UI (m/w/d)", "Professorin für Produktdesign", "Workshop Moderator", "Mentor UX"], { no: ["Dozen Designer"] }),
  exc('de', 'study', 'proband', `proband${WORD}|teilnehmer${WORD}|arzt${WORD}|mediziner${WORD}`, ["Proband UX Studie", "Arzt (m/w/d), Nutzerforschung", "Teilnehmer Nutzerstudie"], { no: ["Teilnahme Lead"] }),
  exc('de', 'records', 'aktenverwaltung', `aktenverwalt${WORD}|dokumentenmanag${WORD}`, ["Informationsarchitekt, Aktenverwaltung", "Dokumentenmanagement"], { no: ["Akte Lead"] }),
  exc('de', 'physical-evidence', 'physische-evidenz', `${WORD}(?:physisch|haushaltsgerat|hydraulik|hydraulisch|pneumatik|pneumatisch|zerspan|schweiss|werkzeug|vorrichtung|ventil|beleuchtung|leuchte|baugruppe|bauteil|blech|kunststoff|spritzguss|fahrrad|mobel|maschine)${WORD}|${WORD}kran(?:e|en|ar)?|kuche(?:n)?|cnc`, ["Produktdesigner - Vorrichtungsbau", "Produktdesigner physisch", "Produktdesigner Haushaltsgeräte", "Produktdesigner Werkzeugbau", "Produktdesigner - Küche", "Produktdesigner – Fahrräder", "Produktdesigner Möbel", "Produktdesigner Digital für Druckmaschinen", "Produktdesigner - Maschinenbau", "Produktdesigner – Mobilkrane", "Produktdesigner - Spritzguss"], { no: ["Physiker Lead"] }),
];
