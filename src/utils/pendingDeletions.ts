import type { DeletionEntityType, PendingDeletionRecord } from '../types/store';

/**
 * Returns a Set of entity IDs that currently have a Stage-1 ("pending_approval")
 * deletion request so operational lists hide them immediately until management
 * either approves final deletion or rejects and restores them.
 */
export function getPendingDeleteIdSet(
  pendingDeletions: PendingDeletionRecord[] | undefined,
  entityType: DeletionEntityType
): Set<string> {
  const ids = new Set<string>();
  if (!pendingDeletions || pendingDeletions.length === 0) return ids;
  for (const r of pendingDeletions) {
    if (r.status === 'pending_approval' && r.entityType === entityType) {
      ids.add(r.entityId);
    }
  }
  return ids;
}
