/**
 * The PRICE TABLE of the spend guard, as data (row D12, contract C5). Prices are micro-USD per MILLION tokens (a price of USD 1 per million tokens is `1_000_000n`, which is one micro-USD per token).
 *
 * EVERY ENTRY IS UNVERIFIED. This row has no network, no key and no provider SDK, so no published price was read. The one entry below is a deliberately HIGH PLACEHOLDER (a ceiling,
 * so a reservation over-states the cost and the guard fails safe) and `verified` stays `false` until S2 (the verified budget) and D13 (the classifier) replace it with the provider's published
 * price and a source. A model id that is not a key of this table is REFUSED by `reserve` (`unknown_model`), never guessed.
 */
export interface ModelPrice {
  /** Micro-USD per million INPUT tokens. */
  readonly inputMicroPerMTok: bigint;
  /** Micro-USD per million OUTPUT tokens. */
  readonly outputMicroPerMTok: bigint;
  /** Where the number comes from (a URL and a date once verified). */
  readonly source: string;
  /** `true` only after a person compared the numbers with the provider's own price page. Nothing in this repository is verified yet. */
  readonly verified: boolean;
}

export type PriceTable = Readonly<Record<string, ModelPrice>>;

export const PRICE_TABLE: PriceTable = {
  'claude-haiku-5-5': {
    inputMicroPerMTok: BigInt(5_000_000),
    outputMicroPerMTok: BigInt(25_000_000),
    source: 'PLACEHOLDER ceiling (USD 5 in, USD 25 out per million tokens), NOT a published price: S2 and D13 must replace it',
    verified: false,
  },
};

/** The price of a model, or `null` when the id is not in the table (own keys only: `constructor` and `__proto__` are not models). */
export function priceFor(table: PriceTable, model: string): ModelPrice | null {
  return typeof model === 'string' && Object.hasOwn(table, model) ? (table[model] as ModelPrice) : null;
}
