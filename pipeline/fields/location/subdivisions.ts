/**
 * The subdivisions the location parser reads (row D10b), as DATA: the 50 US states and DC, the 13 Canadian provinces and territories, and the
 * four nations of the United Kingdom.
 *
 * A state or province can be written with its two-letter code (`CA`, `TX`: capitals only) or its name (`California`, `Texas`, any case). Many of
 * those codes are ALSO the ISO code of a country (`CA` Canada, `DE` Germany, `IN` India, `IL` Israel ...): `COLLISION_CODES` below is computed from
 * the two tables, and the parser resolves each through the place index (`parse.ts`), never by a guess.
 *
 * GeoNames `admin1Code` of the place file (`places/cities.tsv`): a US place carries the state code itself (`CA`, `NY`, `DC`); a Canadian place carries a
 * NUMBER. The numbers below were read from the real file, one anchor city per province (`CANADA_ANCHORS`: `subdivisions.test.ts` checks every
 * pair against the file). Nunavut has NO city of 15,000 inhabitants or more, so the file holds no row with its code: its number is `null` and a
 * `NU` location never matches a Canadian city.
 */

/** `code|name` of every US state and DC (alternative names after further `|`). */
export const US_STATE_ROWS: readonly string[] = [
  'AL|Alabama', 'AK|Alaska', 'AZ|Arizona', 'AR|Arkansas', 'CA|California', 'CO|Colorado', 'CT|Connecticut', 'DE|Delaware',
  'DC|District of Columbia|Washington DC|Washington D.C.|D.C.', 'FL|Florida', 'GA|Georgia', 'HI|Hawaii', 'ID|Idaho', 'IL|Illinois', 'IN|Indiana', 'IA|Iowa',
  'KS|Kansas', 'KY|Kentucky', 'LA|Louisiana', 'ME|Maine', 'MD|Maryland', 'MA|Massachusetts', 'MI|Michigan', 'MN|Minnesota',
  'MS|Mississippi', 'MO|Missouri', 'MT|Montana', 'NE|Nebraska', 'NV|Nevada', 'NH|New Hampshire', 'NJ|New Jersey', 'NM|New Mexico',
  'NY|New York|New York State', 'NC|North Carolina', 'ND|North Dakota', 'OH|Ohio', 'OK|Oklahoma', 'OR|Oregon', 'PA|Pennsylvania', 'RI|Rhode Island',
  'SC|South Carolina', 'SD|South Dakota', 'TN|Tennessee', 'TX|Texas', 'UT|Utah', 'VT|Vermont', 'VA|Virginia', 'WA|Washington',
  'WV|West Virginia', 'WI|Wisconsin', 'WY|Wyoming',
];

/** `code|name|GeoNames admin1 code` (empty when the file has none) of every Canadian province and territory. */
export const CANADA_PROVINCE_ROWS: readonly string[] = [
  'AB|Alberta|01',
  'BC|British Columbia|02',
  'MB|Manitoba|03',
  'NB|New Brunswick|04',
  'NL|Newfoundland and Labrador|05',
  'NS|Nova Scotia|07',
  'ON|Ontario|08',
  'PE|Prince Edward Island|09',
  'QC|Quebec|10',
  'SK|Saskatchewan|11',
  'YT|Yukon|12',
  'NT|Northwest Territories|13',
  'NU|Nunavut|',
];

/** One real city of the place file per province whose `admin1Code` the numbers above were read from (a test checks each against `cities.tsv`). */
export const CANADA_ANCHORS: Readonly<Record<string, string>> = {
  AB: 'Calgary',
  BC: 'Vancouver',
  MB: 'Winnipeg',
  NB: 'Moncton',
  NL: "St. John's",
  NS: 'Halifax',
  ON: 'Toronto',
  PE: 'Charlottetown',
  QC: 'Québec',
  SK: 'Saskatoon',
  YT: 'Whitehorse',
  NT: 'Yellowknife',
};

/** The four nations of the United Kingdom: a trailing one is the country `GB` with the nation as `admin`. */
export const GB_NATIONS: readonly string[] = ['England', 'Scotland', 'Wales', 'Northern Ireland'];

/**
 * The 16 German states (`Bundesländer`), by NAME only (their two-letter codes collide with country codes: `BE`, `SL`, `SN` ...), `code|German name|English name`. A state is an admin unit, never a city
 * (fix round D10b-1: `Bayern` is not looked up as a place); its `admin` is the ISO 3166-2 code and its country is `DE`. The place file's `admin1Code` numbers for Germany are not read here.
 */
export const DE_STATE_ROWS: readonly string[] = [
  'BW|Baden-Württemberg|Baden-Wuerttemberg',
  'BY|Bayern|Bavaria',
  'BE|Berlin',
  'BB|Brandenburg',
  'HB|Bremen',
  'HH|Hamburg',
  'HE|Hessen|Hesse',
  'MV|Mecklenburg-Vorpommern|Mecklenburg-Western Pomerania',
  'NI|Niedersachsen|Lower Saxony',
  'NW|Nordrhein-Westfalen|North Rhine-Westphalia',
  'RP|Rheinland-Pfalz|Rhineland-Palatinate',
  'SL|Saarland',
  'SN|Sachsen|Saxony',
  'ST|Sachsen-Anhalt|Saxony-Anhalt',
  'SH|Schleswig-Holstein',
  'TH|Thüringen|Thuringia',
];

/**
 * Subdivision names that are ALSO the commonest city of that name (`New York`, `Washington`, `Berlin`, `Hamburg`, `Bremen`): standing ALONE they are read as the city, and as the
 * subdivision only after another part (`Buffalo, New York`). Every other subdivision name standing alone (`Ontario`, `California`, `Bayern`) is an admin unit and is never looked up as a city.
 */
export const CITY_STATE_NAMES: readonly string[] = ['New York', 'Washington', 'Washington DC', 'Washington D.C.', 'Berlin', 'Hamburg', 'Bremen'];
