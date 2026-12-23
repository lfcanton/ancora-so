/**
 * Design stems in any other language or script (row D10a): AMBIGUOUS, plus one exclude row for engineers in Hebrew. A title in a language the tables
 * do not cover that contains a design stem could be a design job, so it is `uncertain` and the model reads it.
 * Latin stems cover compounds (`webdesigner`, `uxdesign`) but not `designated`, `designing` or `designation`.
 */
import { amb, exc, WORD } from './build.ts';
import type { RuleRow } from '../types.ts';

export const XX_RULES: readonly RuleRow[] = [
  amb('xx', 'design-stem', `${WORD}design(?:er|ers|erin|erinnen|ern|eur|euse|ador|adora|ar|are|ista|s)?`, ['Webdesigner', 'UXDesign Lead', 'Designs Lead', 'Interactiondesign'], { no: ['Designated Driver', 'Designing Things', 'Designation Manager'] }),
  amb('xx', 'cyrillic', `${WORD}дизайн${WORD}`, ['Дизайнер интерфейсов', 'Ведущий UX-дизайнер'], { no: ['Менеджер по продажам'] }),
  amb('xx', 'kana', `${WORD}デザイ(?:ン|ナー)${WORD}`, ['UIデザイナー', 'プロダクトデザイン'], { no: ['営業'] }),
  amb('xx', 'han', `${WORD}[设設][计計]${WORD}`, ['产品设计师', '交互設計'], { no: ['销售经理'] }),
  amb('xx', 'hangul', `${WORD}디자[인이]${WORD}`, ['UX 디자이너', '프로덕트 디자인'], { no: ['영업 매니저'] }),
  amb('xx', 'turkish', `${WORD}tasarim${WORD}`, ['Ürün Tasarımcısı', 'Kıdemli Tasarım Lideri'], { no: ['Satış Müdürü'] }),
  amb('xx', 'finnish', `${WORD}suunnittel${WORD}`, ['UX-suunnittelija', 'Käyttöliittymäsuunnittelija'], { no: ['Myyntipäällikkö'] }),
  amb('xx', 'hungarian', `${WORD}tervezo${WORD}`, ['UX tervező', 'Terméktervező'], { no: ['Értékesítési vezető'] }),
  amb('xx', 'arabic', `${WORD}(?:تصميم|مصمم)${WORD}`, ['مصمم واجهات', 'مدير تصميم المنتج'], { no: ['مدير مبيعات'] }),
  amb('xx', 'hebrew', `מעצב${WORD}`, ['מעצב מוצר', 'מעצבת UX'], { no: ['מנהל מכירות'] }),
  amb('xx', 'greek', `σχεδι(?:αστ|ασμ|αση)${WORD}`, ['Σχεδιαστής UX', 'Σχεδιάστρια προϊόντος', 'Σχεδιασμός εμπειρίας χρήστη', 'Σχεδιασμός προϊόντος'], { no: ['Διευθυντής πωλήσεων'] }),
  // D10a-8: the Serbo-Croatian, Slovene and Czech stem (`dizajner`, `dizajn proizvoda`): a design stem like `design`, so `uncertain`, never dropped.
  amb('xx', 'dizajn-stem', `${WORD}dizajn${WORD}`, ['Dizajner', 'Dizajner korisničkog iskustva', 'Dizajner proizvoda', 'UX dizajn'], { no: ['Prodajni menadžer'] }),
  // R4: ANOTHER KIND OF DESIGN in these scripts (graphic, kind `design-kind`): a stem next to it stays `out_of_scope` (`Dizajner grafički`).
  exc('xx', 'graphic', 'slavic-graphic', `${WORD}grafi(?:ck|k)${WORD}`, ['Dizajner grafički', 'Grafički dizajn', 'Grafik Tasarımcısı'], { no: ['Grafit Lead', 'Graficzny'] }),
  exc('xx', 'graphic', 'cyrillic-graphic', `${WORD}графическ${WORD}`, ['Графический дизайнер', 'Дизайнер графических интерфейсов'], { no: ['Дизайнер интерфейсов'] }),
  exc('xx', 'graphic', 'kana-graphic', `${WORD}グラフィック${WORD}`, ['グラフィックデザイナー'], { no: ['UIデザイナー'] }),
  // D10a-1: an engineer or developer in another script (Hebrew): the design phrase next to it names the subject of the job.
  exc('xx', 'engineering', 'hebrew-engineer', `מהנדס${WORD}|מפתח${WORD}`, ['מהנדס UX/UI', 'מפתח תוכנה', 'מהנדסת מערכות'], { no: ['מנהל מכירות'] }),
];
