/** Polish rules (row D10a). Matched on the folded form: `projektant` stays, `użytkownika` is `uzytkownika`, `ł` is `l`. A bare `projektant` is AMBIGUOUS (construction, interiors, machines). */
import { amb, exc, inc, productPhraseRows, NOT_UI_AFTER, UXUI, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

const PRJ = 'projektant(?:ka|ki|ow)?';

export const PL_RULES: readonly RuleRow[] = [
  ...productPhraseRows('pl', 'product', 'projektant-produktu', `${PRJ} produkt${WORD}`, ['Projektant produktu', 'Projektantka produktów', 'Starszy projektant produktu'], ['Projektantka produktów cyfrowych', 'Projektant produktu UX', 'Projektant produktu - Aplikacje mobilne', 'Projektant produktu cyfrowego']),
  inc('pl', 'uxui', 'projektant-ux', `${PRJ} ${UXUI}|${PRJ} (?:interfejs${WORD}|doswiadcz${WORD})|ux ?design(?:er)?s?`, ['Projektant UX/UI', 'Projektantka interfejsów', 'Projektant doświadczeń użytkownika', 'UX Designer']),
  inc('pl', 'interaction', 'projektant-interakcji', `${PRJ} interakcji`, ['Projektant interakcji']),
  inc('pl', 'research', 'badacz-ux', `badacz(?:ka|e|ki)? (?:ux|uzytkownik${WORD})|badani[ae] uzytkownik${WORD}`, ['Badacz UX', 'Badaczka użytkowników', 'Badania użytkowników']),
  inc('pl', 'content', 'projektant-tresci', `${PRJ} tresci`, ['Projektant treści', 'Projektantka tresci']),
  inc('pl', 'service', 'projektant-uslug', `${PRJ} uslug`, ['Projektant usług', 'Projektantka uslug']),

  amb('pl', 'projektant', PRJ, ['Projektant', 'Starsza projektantka']),
  amb('pl', 'kreatywny', `kreatywn${WORD}`, ['Dyrektor kreatywny', 'Kreatywna Lead'], { no: ['Kreatywa'] }),
  amb('pl', 'badacz', 'badacz(?:ka|e|ki)?', ['Badacz', 'Badaczka']),

  exc('pl', 'engineering', 'programista', `programist${WORD}|inzynier${WORD}|deweloper${WORD}`, ['Programista Java', 'Inżynier oprogramowania', 'Deweloper'], { no: ['Programowanie'] }),
  exc('pl', 'sales', 'sprzedaz', `sprzedaz${WORD}|handlowiec|handlowc${WORD}`, ['Specjalista ds. sprzedaży', 'Handlowiec', 'Kierownik sprzedaży'], { no: ['Sprzed'] }),
  exc('pl', 'marketing', 'marketing', `marketing${WORD}|reklam${WORD}`, ['Specjalista ds. marketingu', 'Marketingowiec', 'Reklama'], { no: ['Marketplace'] }),
  exc('pl', 'recruiting', 'rekruter', `rekruter${WORD}|rekrutac${WORD}`, ['Rekruter IT', 'Specjalista ds. rekrutacji'], { no: ['Rekrut'] }),
  exc('pl', 'graphic', 'grafik', `graficzn${WORD}|grafik${WORD}`, ['Grafik komputerowy', 'Projektant graficzny'], { no: ['Graf'] }),
  exc('pl', 'brand', 'marka', `marki|marka`, ['Menedżer marki', 'Specjalista ds. marka'], { no: ['Markowy'] }),
  exc('pl', 'motion-art', 'animacja', `animat${WORD}|animacj${WORD}|wideo|ilustrat${WORD}|fotograf${WORD}`, ['Animator 3D', 'Montażysta wideo', 'Ilustrator'], { no: ['Emocja'] }),
  exc('pl', 'physical', 'przemyslowy', `przemyslow${WORD}|wnetrz${WORD}|moda|mody|odziez${WORD}|tekstyl${WORD}|meblow${WORD}|konstruktor${WORD}|mechanicz${WORD}|elektry${WORD}|elektron${WORD}|architekt${WORD}`, ['Projektant wzornictwa przemysłowego', 'Projektant wnętrz', 'Projektant mody', 'Konstruktor mechanik'], { no: ['Modyfikacja'] }),
  exc('pl', 'admin', 'ksiegowa', `ksiegow${WORD}|finans${WORD}|prawn${WORD}|administrac${WORD}|kadr${WORD}`, ['Księgowa', 'Specjalista ds. finansów', 'Radca prawny', 'Specjalista ds. kadr'], { no: ['Finał'] }),

  // ---- exclude: a design phrase names the subject or the audience of ANOTHER job, or the title says the product is physical (D10a-1, D10a-2) ----
  exc('pl', 'engineering', 'oprogramowanie', `oprogramowan${WORD}|software|informatyk${WORD}`, ["Specjalista ds. oprogramowania", "Informatyk"], { no: ["Softwares Lead"] }),
  exc('pl', 'quality', 'jakosc', `(?<!usability )tester${WORD}|jakosc|jakosci|qa`, ["Tester oprogramowania", "Specjalista ds. jakości UX/UI"], { no: ["Usability Tester", "Jakos Lead"] }),
  exc('pl', 'analytics', 'business-intelligence', 'analityk (?:danych|biznesow(?:y|a)|bi)', ["Analityk danych", "Analityk BI"], { no: ["Analitycy Lead"] }),
  exc('pl', 'people', 'talent', `talent${WORD}|zasob(?:y|ow) ludzk(?:ie|ich)|people operations`, ["Talent Acquisition Specialist", "Specjalista ds. zasobów ludzkich"], { no: ["Talk Designer"] }),
  exc('pl', 'assistant', 'asystent', `asystent${WORD}|sekretar${WORD}`, ["Asystent projektanta produktu", "Asystentka zarządu"], { no: ["Asystencja Lead"] }),
  exc('pl', 'customer', 'obsluga-klienta', 'obslug[ai] klienta|sukces klienta|opiekun klienta|onboarding klienta', ["Specjalista ds. obsługi klienta UX", "Opiekun klienta, Design usług"], { no: ["Klientela Lead"] }),
  exc('pl', 'education', 'instruktor', `instruktor${WORD}|nauczyciel${WORD}|wykladowc${WORD}|trener${WORD}|profesor${WORD}|warsztat${WORD}|kurs${WORD}|bootcamp|mentor${WORD}|facylitator${WORD}`, ["Instruktor UX/UI", "Wykładowca projektowania produktu", "Prowadzący warsztaty UX", "Mentor UX"], { no: ["Kur Designer"] }),
  exc('pl', 'study', 'uczestnik', `uczestnik${WORD}|lekarz${WORD}|medyczn${WORD}|klinicz${WORD}`, ["Uczestnik badania UX", "Lekarz, Badania użytkowników"], { no: ["Uczestnictwo Lead"] }),
  exc('pl', 'records', 'zarzadzanie-dokumentami', `zarzadzani[ae] dokument${WORD}|archiwist${WORD}|records management`, ["Architekt informacji, Zarządzanie dokumentami", "Archiwista"], { no: ["Zarzadca Lead"] }),
  exc('pl', 'physical-evidence', 'dowod-fizyczny', `fizyczn${WORD}|agd|hydrauliczn${WORD}|pneumatyczn${WORD}|kuchenn${WORD}|kuchni|cnc|obrobk${WORD}|spawani${WORD}|spawacz${WORD}|oprzyrzadowan${WORD}|zawor${WORD}|oswietleni${WORD}|oprawy|montaz${WORD}|(?<!(?:ui|ux|design|systemu) )komponent${WORD}${NOT_UI_AFTER}|blach${WORD}|tworzyw${WORD}|wtrysk${WORD}|rower${WORD}|mebl${WORD}|maszyn(?:a|y|e|ie|ach|om|ami)?|zuraw(?:ie|ia|iem|i|ow)?`, ["Projektant produktu - Spawanie", "Projektant produktu fizycznego", "Projektant produktu AGD", "Projektant produktu - Obróbka CNC", "Projektant produktu - Zawory", "Projektant produktu – Rowery", "Projektant produktu - Meble", "Projektant produktu - Maszyny", "Projektant produktu - Żurawie"], { no: ["Projektant produktu, Komponenty UI", "Fizykalny Lead"] }),
];
