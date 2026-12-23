/** Italian rules (row D10a). A bare `progettista` is AMBIGUOUS: it is as often a mechanical or building designer. */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const DSG = '(?:designers?|progettist[ai])';

export const IT_RULES: readonly RuleRow[] = [
  ...productPhraseRows('it', 'product', 'designer-di-prodotto', `${DSG} (?:di |del )?prodott[oi]|design (?:di |del )?prodott[oi]`, ['Designer di prodotto', 'Design di prodotto', 'Progettista di prodotto'], ['Design di prodotto digitale', 'Progettista del prodotto digitale', 'Designer di prodotto UX', 'Designer di prodotto - App mobile']),
  inc('it', 'uxui', 'progettista-ux', `${DSG} ${UXUI}|${DSG} (?:di |dell')?(?:interfacc(?:e|ia)|esperienza(?: utente)?)`, ['Progettista UX', 'Designer UX/UI', 'Designer di interfacce', "Progettista dell'esperienza utente"]),
  inc('it', 'interaction', 'designer-di-interazione', `${DSG} (?:di |dell')?interazione`, ['Designer di interazione', "Progettista dell'interazione"]),
  inc('it', 'research', 'ricercatore-ux', 'ricerca(?:tore|tori|trice|trici) (?:ux|utent[ei])|ricerca (?:ux|utent[ei])', ['Ricercatore UX', 'Ricercatrice utenti', 'Ricerca utenti']),
  inc('it', 'content', 'designer-di-contenuti', `${DSG} (?:di )?contenut[oi]`, ['Designer di contenuti', 'Progettista di contenuto']),
  inc('it', 'systems', 'sistemi-di-design', 'sistem[ai] di design', ['Specialista sistemi di design', 'Sistema di design'], { no: ['Sistemi design'] }),
  inc('it', 'service', 'designer-di-servizi', `${DSG} (?:di )?serviz(?:io|i)`, ['Designer di servizi', 'Progettista di servizio']),

  amb('it', 'progettista', 'progettist[ai]', ['Progettista', 'Progettisti']),
  amb('it', 'creativo', 'creativ[oiae]', ['Direttore Creativo', 'Creativa'], { no: ['Creatività'] }),
  amb('it', 'ricercatore', 'ricerca(?:tore|tori|trice|trici)', ['Ricercatore', 'Ricercatrice']),

  exc('it', 'engineering', 'ingegnere', 'ingegner[ei]|ingegneria|sviluppa(?:tore|tori|trice|trici)|programma(?:tore|tori|trice|trici)', ['Ingegnere software', 'Sviluppatrice Backend', 'Programmatore'], { no: ['Ingegnoso'] }),
  exc('it', 'sales', 'vendite', 'vendite|vendi(?:tore|tori|trice|trici)|commerciale|commerciali', ['Responsabile vendite', 'Addetto commerciale', 'Venditore'], { no: ['Commercialista'] }),
  exc('it', 'marketing', 'marketing', 'comunicazione|social media', ['Responsabile comunicazione', 'Addetta alla comunicazione'], { no: ['Marketplace'] }),
  exc('it', 'recruiting', 'recruiter', 'selezione del personale|reclutamento', ['Addetto al reclutamento', 'Selezione del personale IT'], { no: ['Reclutato'] }),
  exc('it', 'graphic', 'grafico', 'grafic[oai]', ['Grafico pubblicitario', 'Designer grafico'], { no: ['Graficamente'] }),
  exc('it', 'brand', 'brand', 'marchio|marchi', ['Responsabile marchio', 'Gestione dei marchi'], { no: ['Marchiano'] }),
  exc('it', 'motion-art', 'animazione', `animazione|anima(?:tore|tori|trice|trici)|illustra(?:tore|tori|trice|trici)|fotograf${WORD}`, ['Animatore 3D', 'Fotografo', 'Illustratrice'], { no: ['Ilustre'] }),
  exc('it', 'physical', 'industriale', `industriale|interni|moda|tessile|gioielli|arredamento|meccanic[oai]|elettric[oai]|elettronic[oai]|architett${WORD}`, ['Designer industriale', 'Designer di interni', 'Fashion designer moda', 'Architetto'], { no: ['Modale'] }),
  exc('it', 'admin', 'contabile', `contabil${WORD}|finanz${WORD}|legale|avvocat${WORD}|amministrativ${WORD}|risorse umane`, ['Contabile', 'Analista finanziario', 'Avvocato', 'Impiegata amministrativa'], { no: ['Legalmente'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('it', 'engineering', 'software', 'software|informatic[oa]', ["Progettista software", "Tecnico informatico"], { no: ["Softwares Lead"] }),
  exc('it', 'quality', 'qualita', 'qualita|collaudo|(?<!usability )tester|test automation|qa', ["Responsabile qualità UX/UI", "Tester software", "Collaudo impianti"], { no: ["Usability Tester", "Qualifica Lead"] }),
  exc('it', 'analytics', 'business-intelligence', 'analista dati|analista di business|analista bi', ["Analista BI", "Analista dati, Design System"], { no: ["Analisti Lead"] }),
  exc('it', 'people', 'talent', 'talent|talenti|gestione del personale|people operations', ["Talent Acquisition Specialist", "Gestione dei talenti"], { no: ["Talentuoso Lead"] }),
  exc('it', 'assistant', 'assistente', 'assistent[ei]|segretari[oa]|coordinat(?:ore|rice|ori) (?:di )?team', ["Assistente del Designer di prodotto", "Coordinatore di team, Design di prodotto"], { no: ["Assistenza Lead"] }),
  exc('it', 'customer', 'assistenza-clienti', 'assistenza clienti|servizio clienti|customer care|successo del cliente|gestore clienti', ["Addetto assistenza clienti UX", "Customer Care Specialist"], { no: ["Clientela Lead"] }),
  exc('it', 'education', 'istruttore', 'istruttor[ei]|docent[ei]|insegnant[ei]|formator[ei]|professor[ei]|professoressa|trainer|workshop|corso|corsi|bootcamp|mentor|facilitator(?:e|i|trice)', ["Istruttore UX/UI", "Docente di design di prodotto", "Facilitatore workshop design", "Mentor UX"], { no: ["Corsaro Lead"] }),
  exc('it', 'study', 'partecipante', 'partecipant[ei]|medic[oi]|dottor(?:e|i|essa)|clinic[oai]', ["Partecipante ricerca UX", "Medico, Ricerca utenti"], { no: ["Partecipazione Lead"] }),
  exc('it', 'records', 'gestione-documentale', 'gestione documentale|records management|archivist[ai]', ["Architetto dell'informazione, Gestione documentale", "Archivista"], { no: ["Gestioni Lead"] }),
  exc('it', 'physical-evidence', 'evidenza-fisica', `fisic[oai]|elettrodomestic${WORD}|idraulic${WORD}|pneumatic${WORD}|cucin${WORD}|cnc|saldatur${WORD}|attrezzatur${WORD}|valvol${WORD}|illuminazione|illuminotecnic${WORD}|assemblagg${WORD}|(?<!(?:ui|ux|design|sistem[ai]) )(?<!(?:ui|ux|design|sistem[ai]) di )component[ei]${NOT_UI_AFTER}|lamier${WORD}|plastic${WORD}|stampaggio|bicicl${WORD}|bici|mobili|macchin(?:a|e|ari|ario)|gru|stamp(?:o|i)|iniezione`, ["Progettista di prodotto - Valvole", "Progettista di prodotto fisico", "Designer di prodotto elettrodomestici", "Progettista di prodotto - Saldature", "Progettista di prodotto – Biciclette", "Progettista di prodotto - Mobili", "Progettista di prodotto - Macchine", "Progettista di prodotto - Gru", "Progettista di prodotto digitale – stampi per iniezione"], { no: ["Designer di prodotto, Componenti UI", "Fisicamente Lead"] }),
];
