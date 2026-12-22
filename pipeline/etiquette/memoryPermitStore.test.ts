import { createMemoryPermitStore } from './memoryPermitStore.ts';
import { describePermitStoreContract } from './testing/permitStoreContract.ts';

describePermitStoreContract('in memory', () => {
  const store = createMemoryPermitStore();
  return { store, rowCount: async (host) => store.rowCount(host) };
});
