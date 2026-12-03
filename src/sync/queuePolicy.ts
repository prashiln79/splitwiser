export interface QueuePolicyItem {
  id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  attempts: number;
  last_attempt_at?: number | null;
  status: 'pending' | 'processing' | 'failed';
}

/**
 * Computes the entity-scoped FIFO ordering key so dependent mutations on the same
 * record (e.g. CREATE -> UPDATE -> DELETE) never execute out of order if an
 * earlier operation is deferred by exponential backoff or fails.
 */
export function getQueueEntityKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

export function getBackoffDelayMs(attempts: number): number {
  return Math.min(1500 * Math.pow(2, Math.max(0, attempts)), 60000);
}

/**
 * Evaluates whether a queued operation may execute now or must be deferred to
 * preserve per-entity FIFO ordering.
 */
export function shouldExecuteQueueItem(
  item: QueuePolicyItem,
  nowMs: number,
  blockedEntityKeys: Set<string>
): { execute: boolean; entityKey: string } {
  const entityKey = getQueueEntityKey(item.entity_type, item.entity_id);
  if (blockedEntityKeys.has(entityKey)) {
    return { execute: false, entityKey };
  }

  const backoffMs = getBackoffDelayMs(item.attempts);
  if (item.last_attempt_at && nowMs - item.last_attempt_at < backoffMs) {
    blockedEntityKeys.add(entityKey);
    return { execute: false, entityKey };
  }

  return { execute: true, entityKey };
}
