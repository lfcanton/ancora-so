/**
 * Single source for the product name and production origin (J91, J94).
 * No `next/*` imports so server code, client code, metadata routes and tests
 * all read the same constants.
 */
export const PRODUCT_NAME = 'ancora';
export const PRODUCT_ORIGIN = 'https://ancora.so';
