/** One row of `pipeline/fields/places/cities.tsv` (GeoNames `cities15000`, D10g). */
export interface PlaceRow {
  readonly geonameId: number;
  readonly name: string;
  readonly asciiName: string;
  readonly countryCode: string;
  /** GeoNames admin1 code; `''` when the file has none. */
  readonly admin1Code: string;
  readonly population: number;
  readonly timezone: string;
  /** Alternate names kept in the TSV (NFC, file order, folded-deduplicated, capped). */
  readonly alt: readonly string[];
}

/** What a folded place name resolves to in the index: the fields D10b needs to rank and disambiguate. */
export interface PlaceCandidate {
  readonly geonameId: number;
  readonly countryCode: string;
  readonly admin1Code: string;
  readonly population: number;
  readonly name: string;
}
