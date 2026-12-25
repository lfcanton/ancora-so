# Places

Place-name data used to match locations to countries and cities.

## GeoNames

`cities.tsv` comes from GeoNames (https://www.geonames.org/), licensed under
the Creative Commons Attribution 4.0 International License (CC BY 4.0),
https://creativecommons.org/licenses/by/4.0/.

- **Source:** GeoNames `cities15000`, https://download.geonames.org/export/dump/cities15000.zip (downloaded 2026-12-23).
- **Changes:** filtered to cities of at least 15,000 inhabitants, reformatted as TSV and reduced to the columns needed for matching. GeoNames' `cities15000` also includes a small number of capitals below that size.

See `NOTICE` at the repository root.
