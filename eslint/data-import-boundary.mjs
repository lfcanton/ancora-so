// Principle 6: web code reads postings only through `lib/data`.
// The fixture, sample data and SnapshotSource internals are private to the
// data layer (and tests inside/around it), never imported by app code.

const RESTRICTED_MESSAGE =
  'Do not import lib/data fixtures or source internals here; read postings through lib/data instead (principle 6).';

// Matches any forbidden specifier by path suffix, so relative imports from a
// sibling `lib/` folder (for example `../data/fixture` from `lib/filters`)
// are covered as well as the `@/lib/data/...` alias form.
const RESTRICTED_DATA_PATTERN =
  /(?:^|\/)(?:data\/(?:fixture(?:\.[^/]*)?|fixtures\/.+|source(?:\.[^/]*)?))$/;

export const dataImportBoundaryConfigs = [
  {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx}'],
    ignores: [
      'lib/data/**',
      '**/*.test.{js,jsx,mjs,cjs,ts,tsx}',
      '**/*.spec.{js,jsx,mjs,cjs,ts,tsx}',
      '**/__tests__/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'lib/data/fixture',
                'lib/data/fixture.*',
                '**/lib/data/fixture',
                '**/lib/data/fixture.*',
                '**/data/fixture',
                '**/data/fixture.*',
              ],
              message: RESTRICTED_MESSAGE,
            },
            {
              group: [
                'lib/data/fixtures/*',
                '**/lib/data/fixtures/*',
                '**/data/fixtures/*',
                '**/data/fixtures/**',
              ],
              message: RESTRICTED_MESSAGE,
            },
            {
              group: [
                'lib/data/source',
                'lib/data/source.*',
                '**/lib/data/source',
                '**/lib/data/source.*',
                '**/data/source',
                '**/data/source.*',
              ],
              message: RESTRICTED_MESSAGE,
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: `ImportExpression[source.type="Literal"][source.value=${RESTRICTED_DATA_PATTERN.toString()}]`,
          message: RESTRICTED_MESSAGE,
        },
        {
          selector: `ImportExpression[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.raw=${RESTRICTED_DATA_PATTERN.toString()}]`,
          message: RESTRICTED_MESSAGE,
        },
      ],
    },
  },
];
