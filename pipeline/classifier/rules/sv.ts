/** Swedish rules (row D10a). Matched on the folded form: `användare` is `anvandare`, `ö` is `o`. A bare `formgivare` is AMBIGUOUS. */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const DSG = 'design(?:er|ers)?';

export const SV_RULES: readonly RuleRow[] = [
  ...productPhraseRows('sv', 'product', 'produktdesigner', `produkt ?${DSG}`, ['Produktdesigner', 'Produkt designer', 'Senior produktdesigner'], ['Produktdesigner UX', 'Digital produktdesigner', 'Produktdesigner - Mobilapp', 'UX/UI Produktdesigner']),
  inc('sv', 'uxui', 'ux-designer', `${UXUI} ?${DSG}`, ['UX-designer', 'UI/UX designer', 'UX Design Lead']),
  inc('sv', 'interaction', 'interaktionsdesigner', `interaktions ?${DSG}`, ['Interaktionsdesigner']),
  inc('sv', 'research', 'ux-forskare', `ux ?forskare|anvandar ?(?:forskare|research|studier|undersokning${WORD})`, ['UX-forskare', 'Användarforskare', 'Användarundersökningar']),
  inc('sv', 'content', 'innehallsdesigner', `innehalls ?${DSG}|ux ?(?:skribent|textforfattare)`, ['Innehållsdesigner', 'UX-skribent', 'UX-textförfattare']),
  inc('sv', 'systems', 'designsystem', 'design ?system(?:et|en)', ['Designsystemet Lead', 'Designsystemen ansvarig'], { no: ['Designsystembyggare'] }),
  inc('sv', 'service', 'tjanstedesigner', `tjanste ?${DSG}`, ['Tjänstedesigner', 'Tjänstedesign Lead']),

  amb('sv', 'formgivare', 'formgivare', ['Formgivare', 'Senior formgivare']),
  amb('sv', 'kreativ', `kreativ${WORD}`, ['Kreativ Lead', 'Kreativ chef']),
  amb('sv', 'forskare', 'forskare', ['Forskare', 'Senior forskare']),

  exc('sv', 'engineering', 'utvecklare', `${WORD}utvecklare${WORD}|${WORD}ingenjor${WORD}|programmerare${WORD}`, ['Systemutvecklare', 'Mjukvaruingenjör', 'Programmerare'], { no: ['Utveckling'] }),
  exc('sv', 'sales', 'saljare', `saljare${WORD}|saljchef${WORD}|forsaljning${WORD}|kundansvarig${WORD}`, ['Säljare', 'Försäljningschef', 'Kundansvarig'], { no: ['Sälj'] }),
  exc('sv', 'marketing', 'marknadsforing', `marknadsfor${WORD}|kommunikat${WORD}`, ['Marknadsförare', 'Marknadsföringschef', 'Kommunikatör'], { no: ['Marknad'] }),
  exc('sv', 'recruiting', 'rekryterare', `rekryter${WORD}|rekrytering${WORD}`, ['Rekryterare', 'Rekryteringsansvarig'], { no: ['Rekryt'] }),
  exc('sv', 'graphic', 'grafisk', `grafisk${WORD}`, ['Grafisk formgivare', 'Grafisk designer'], { no: ['Grafit'] }),
  exc('sv', 'brand', 'varumarke', `varumarke${WORD}`, ['Varumärkesansvarig', 'Varumärkesstrateg'], { no: ['Varuhus'] }),
  exc('sv', 'motion-art', 'animation', `animat${WORD}|${WORD}video${WORD}|illustrat${WORD}|fotograf${WORD}`, ['Animatör', 'Videoproducent', 'Illustratör'], { no: ['Anim'] }),
  exc('sv', 'physical', 'industridesign', `industri ?design${WORD}|inredning${WORD}|mode|modedesign${WORD}|textil${WORD}|konstruktor${WORD}|mekanik${WORD}|elektr${WORD}|arkitekt${WORD}`, ['Industridesigner', 'Inredningsarkitekt', 'Modedesigner', 'CAD-konstruktör'], { no: ['Moderator'] }),
  exc('sv', 'admin', 'ekonom', `ekonom${WORD}|redovisning${WORD}|finans${WORD}|jurist${WORD}|administrat${WORD}`, ['Ekonomiassistent', 'Redovisningsekonom', 'Jurist', 'Administratör'], { no: ['Hrvatska Studio'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('sv', 'engineering', 'mjukvara', `mjukvar${WORD}|programvar${WORD}`, ["Mjukvaruspecialist", "Programvaruarkitekt"], { no: ["Mjuk Designer"] }),
  exc('sv', 'quality', 'kvalitet', `kvalitet${WORD}|(?<!usability )testare|testautomat${WORD}|qa`, ["Kvalitetssamordnare UX", "Testare"], { no: ["Usability testare", "Kvalitativ Lead"] }),
  exc('sv', 'analytics', 'business-intelligence', `bi ?analytiker${WORD}|dataanalytiker${WORD}|affarsanalytiker${WORD}`, ["BI-analytiker", "Affärsanalytiker"], { no: ["Analytiker Lead"] }),
  exc('sv', 'people', 'talang', `talang${WORD}|talent${WORD}|personalansvarig${WORD}|people ?operations`, ["Talent Partner", "Personalansvarig"], { no: ["Tal Designer"] }),
  exc('sv', 'assistant', 'assistent', `assistent${WORD}|sekreterare|teamkoordinator${WORD}|koordinator${WORD}`, ["Assistent till produktdesigner", "Teamkoordinator"], { no: ["Assistans Lead"] }),
  exc('sv', 'customer', 'kundservice', `kund(?:service|support|tjanst|framgang)${WORD}`, ["Kundservice UX", "Kundframgång Manager"], { no: ["Kundlojal Lead"] }),
  exc('sv', 'education', 'utbildare', `instruktor${WORD}|larare|forelasare|utbildare|trainer${WORD}|professor${WORD}|workshop${WORD}|kurs${WORD}|bootcamp|mentor${WORD}|handledare|facilitator${WORD}`, ["Utbildare UX", "Lärare i produktdesign", "Föreläsare design", "Workshopledare"], { no: ["Kur Designer"] }),
  exc('sv', 'study', 'deltagare', `deltagare|lakare|medicinsk${WORD}|klinisk${WORD}`, ["Deltagare UX-studie", "Läkare, Användarforskning"], { no: ["Deltagande Lead"] }),
  exc('sv', 'records', 'dokumenthantering', 'dokumenthantering|arkivarie|records management', ["Informationsarkitekt, Dokumenthantering", "Arkivarie"], { no: ["Dokumentera Lead"] }),
  exc('sv', 'physical-evidence', 'fysiskt-bevis', `fysisk${WORD}|vitvaror|hydraulik${WORD}|pneumatik${WORD}|kok${WORD}|cnc|bearbetning${WORD}|svets${WORD}|verktyg${WORD}|fixtur${WORD}|ventil${WORD}|belysning${WORD}|armatur${WORD}|montering${WORD}|(?<!(?:ui|ux|design|system) )komponent${WORD}${NOT_UI_AFTER}|formsprutning|cykl${WORD}|mobler|mobel${WORD}|maskin(?:er|erna|en)?|${WORD}kran(?:ar|en|ens)?`, ["Produktdesigner - Belysningsarmaturer", "Produktdesigner fysisk", "Produktdesigner vitvaror", "Produktdesigner - CNC-bearbetning", "Produktdesigner - Ventiler", "Produktdesigner – Cyklar", "Produktdesigner - Möbler", "Produktdesigner - Maskiner", "Produktdesigner mobilkranar"], { no: ["Produktdesigner, Designsystem komponenter", "Fysikalisk Lead"] }),
];
