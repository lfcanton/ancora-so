/** Clustering and card counts (row D9b, contracts C4). Pure core plus a thin Postgres layer; see `recompute.ts` for where D15a calls it. */
export { normaliseApplyTarget } from './applyTarget.ts';
export { APPLY_TARGET_KEPT_PARAMS, APPLY_TARGET_TRACKING_PARAMS, APPLY_TARGET_TRACKING_PREFIXES } from './applyTargetData.ts';
export { clusterKeyOf, clusterPostings, idLess, type IdLess } from './cluster.ts';
export { hasDescriptionText, requisitionKey, salaryTextKey, workModeKey } from './constraints.ts';
export { cardsOfCompany, countCards, type CardFilter, type CompanyCard } from './counts.ts';
export { memberFromRow, recomputeCompanyClusters, workModeOf, type ClusterRow, type RecomputeResult } from './recompute.ts';
export { locationKey, locationKeys, LOC_HASH_LENGTH, normaliseText } from './text.ts';
export { CLUSTER_KEY_PREFIX, UNASSIGNED_KEY_PREFIX, type ClusterClient, type ClusterMember } from './types.ts';
