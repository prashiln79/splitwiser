import * as Crypto from 'expo-crypto';
import { getDatabase, runInTransaction } from '../db/sqlite';
import { Settlement, SettlementStatus, SyncStatus } from '../types';
import { syncQueue } from '../sync/syncQueue';
import { dispatchNotificationEvent } from '../services/notificationService';
import { formatCurrency, normalizeCurrencyCode } from '../utils/currency';
import { parseFirestoreDate } from '../utils/firestoreDate';
import {
  SettlementTargetValidationInput,
  validateSettlementTargetAndAmount,
} from '../utils/settlementValidation';

export { SettlementTargetValidationInput, validateSettlementTargetAndAmount };

export interface LocalSettlementRow {
  id: string;
  group_id: string;
  from_user_id: string;
  to_user_id: string;
  from_user_name: string;
  to_user_name: string;
  amount: number;
  currency?: string | null;
  status: SettlementStatus;
  note: string | null;
  created_at: number;
  updated_at: number;
  sync_status: SyncStatus;
  is_deleted: number;
}

function rowToSettlement(row: LocalSettlementRow): Settlement {
  return {
    id: row.id,
    groupId: row.group_id,
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    fromUserName: row.from_user_name,
    toUserName: row.to_user_name,
    amount: row.amount,
    currency: row.currency ? normalizeCurrencyCode(row.currency) : 'INR',
    status: row.status,
    note: row.note ?? undefined,
    createdAt: new Date(row.created_at),
    syncStatus: row.sync_status,
    isDeleted: Boolean(row.is_deleted),
  };
}

/**
 * Records a settlement locally with 'pending' status, enqueues it atomically,
 * and returns immediately without network lag.
 */
export async function recordSettlementLocal(
  groupId: string,
  fromUserId: string,
  toUserId: string,
  fromUserName: string,
  toUserName: string,
  amount: number,
  currency: string = 'INR',
  note?: string
): Promise<Settlement> {
  const database = await getDatabase();

  let isPersonalGroup = false;
  let rosterIds: string[] = [];
  try {
    const groupRow = await database.getFirstAsync<{
      is_personal: number;
      group_type: string | null;
      member_ids_json: string | null;
    }>(
      `SELECT is_personal, group_type, member_ids_json FROM local_groups WHERE id = ?`,
      [groupId]
    );
    if (groupRow) {
      isPersonalGroup = Boolean(groupRow.is_personal === 1 || groupRow.group_type === 'personal');
      const parsedIds: string[] = JSON.parse(groupRow.member_ids_json || '[]');
      if (Array.isArray(parsedIds)) rosterIds.push(...parsedIds);
    }
    const memberRows = await database.getAllAsync<{ user_id: string }>(
      `SELECT user_id FROM local_group_members WHERE group_id = ?`,
      [groupId]
    );
    for (const r of memberRows) {
      if (r.user_id && !rosterIds.includes(r.user_id)) rosterIds.push(r.user_id);
    }
  } catch {}

  const guard = validateSettlementTargetAndAmount({
    groupId,
    fromUserId,
    toUserId,
    amount,
    currency,
    isPersonalGroup,
    groupMemberIds: rosterIds,
  });
  if (!guard.isValid) {
    throw new Error(guard.errorMessage || 'Invalid settlement.');
  }

  const normCurrency = guard.normalizedCurrency;
  const roundedAmount = guard.roundedAmount;
  const id = Crypto.randomUUID();
  const now = Date.now();

  const settlement: Settlement = {
    id,
    groupId,
    fromUserId,
    toUserId,
    fromUserName,
    toUserName,
    amount: roundedAmount,
    currency: normCurrency,
    status: 'completed',
    createdAt: new Date(now),
    note,
    syncStatus: 'pending',
    isDeleted: false,
  };

  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `INSERT INTO local_settlements (
        id, group_id, from_user_id, to_user_id, from_user_name, to_user_name, amount, currency, status, note, created_at, updated_at, sync_status, is_deleted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, 'pending', 0)`,
      [
        id,
        groupId,
        fromUserId,
        toUserId,
        fromUserName,
        toUserName,
        roundedAmount,
        normCurrency,
        note ?? null,
        now,
        now,
      ]
    );

    await syncQueue.enqueueInTransaction(txDb, 'settlement', id, 'RECORD_SETTLEMENT', {
      id,
      groupId,
      fromUserId,
      toUserId,
      fromUserName,
      toUserName,
      amount: roundedAmount,
      currency: normCurrency,
      status: 'completed',
      note: note ?? null,
      createdAt: now,
    });
  });
  syncQueue.kick();

  // Dispatch in-app notification to payee
  try {
    if (toUserId && toUserId !== fromUserId) {
      const numAmount = Number(amount) || 0;
      const formattedAmount = formatCurrency(numAmount, normCurrency);

      dispatchNotificationEvent({
        type: 'settlement_created',
        actor: {
          id: fromUserId,
          name: fromUserName,
        },
        groupId,
        settlementId: id,
        targetUserIds: [toUserId],
        params: {
          actorName: fromUserName,
          amount: String(amount),
          amountFormatted: formattedAmount,
          currency: normCurrency,
        },
        dedupeKey: `settlement_created_${id}`,
      }).catch((err) => console.warn('[recordSettlementLocal] Notification failed:', err?.message));
    }
  } catch {}

  return settlement;
}

/**
 * Updates an existing settlement locally inside an atomic transaction and enqueues remote sync.
 */
export async function updateSettlementLocal(
  groupId: string,
  settlementId: string,
  updates: {
    amount?: number;
    currency?: string;
    note?: string;
  }
): Promise<Settlement> {
  const database = await getDatabase();
  const existing = await database.getFirstAsync<LocalSettlementRow>(
    `SELECT * FROM local_settlements WHERE id = ? AND is_deleted = 0`,
    [settlementId]
  );
  if (!existing) {
    throw new Error('Settlement record not found.');
  }

  let isPersonalGroup = false;
  let rosterIds: string[] = [];
  try {
    const groupRow = await database.getFirstAsync<{
      is_personal: number;
      group_type: string | null;
      member_ids_json: string | null;
    }>(
      `SELECT is_personal, group_type, member_ids_json FROM local_groups WHERE id = ?`,
      [groupId]
    );
    if (groupRow) {
      isPersonalGroup = Boolean(groupRow.is_personal === 1 || groupRow.group_type === 'personal');
      const parsedIds: string[] = JSON.parse(groupRow.member_ids_json || '[]');
      if (Array.isArray(parsedIds)) rosterIds.push(...parsedIds);
    }
    const memberRows = await database.getAllAsync<{ user_id: string }>(
      `SELECT user_id FROM local_group_members WHERE group_id = ?`,
      [groupId]
    );
    for (const r of memberRows) {
      if (r.user_id && !rosterIds.includes(r.user_id)) rosterIds.push(r.user_id);
    }
  } catch {}

  const nextAmount = updates.amount !== undefined ? updates.amount : existing.amount;
  const nextCurrency = updates.currency ?? existing.currency ?? 'INR';
  const nextNote = updates.note !== undefined ? updates.note : existing.note ?? undefined;

  const guard = validateSettlementTargetAndAmount({
    groupId,
    fromUserId: existing.from_user_id,
    toUserId: existing.to_user_id,
    amount: nextAmount,
    currency: nextCurrency,
    isPersonalGroup,
    groupMemberIds: rosterIds,
  });
  if (!guard.isValid) {
    throw new Error(guard.errorMessage || 'Invalid settlement update.');
  }

  const now = Date.now();
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_settlements
       SET amount = ?, currency = ?, note = ?, updated_at = ?, sync_status = 'pending'
       WHERE id = ?`,
      [guard.roundedAmount, guard.normalizedCurrency, nextNote ?? null, now, settlementId]
    );

    await syncQueue.enqueueInTransaction(txDb, 'settlement', settlementId, 'UPDATE_SETTLEMENT', {
      id: settlementId,
      groupId,
      fromUserId: existing.from_user_id,
      toUserId: existing.to_user_id,
      amount: guard.roundedAmount,
      currency: guard.normalizedCurrency,
      note: nextNote ?? null,
      updatedAt: now,
    });
  });
  syncQueue.kick();

  return {
    id: settlementId,
    groupId,
    fromUserId: existing.from_user_id,
    toUserId: existing.to_user_id,
    fromUserName: existing.from_user_name,
    toUserName: existing.to_user_name,
    amount: guard.roundedAmount,
    currency: guard.normalizedCurrency,
    status: existing.status,
    note: nextNote,
    createdAt: new Date(existing.created_at),
    syncStatus: 'pending',
    isDeleted: false,
  };
}

/**
 * Soft-deletes a settlement locally inside an atomic transaction and enqueues remote deletion.
 */
export async function deleteSettlementLocal(
  groupId: string,
  settlementId: string
): Promise<void> {
  const database = await getDatabase();
  const existing = await database.getFirstAsync<LocalSettlementRow>(
    `SELECT * FROM local_settlements WHERE id = ?`,
    [settlementId]
  );
  if (!existing || existing.is_deleted === 1) return;

  const now = Date.now();
  await runInTransaction(async (txDb) => {
    await txDb.runAsync(
      `UPDATE local_settlements SET is_deleted = 1, sync_status = 'pending', updated_at = ? WHERE id = ?`,
      [now, settlementId]
    );

    await syncQueue.enqueueInTransaction(txDb, 'settlement', settlementId, 'DELETE_SETTLEMENT', {
      id: settlementId,
      groupId,
      updatedAt: now,
    });
  });
  syncQueue.kick();
}

/**
 * Reads all active settlements for a group from SQLite.
 */
export async function getGroupSettlementsLocal(groupId: string): Promise<Settlement[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalSettlementRow>(
    `SELECT * FROM local_settlements 
     WHERE group_id = ? AND is_deleted = 0 
     ORDER BY created_at DESC`,
    [groupId]
  );

  return rows.map(rowToSettlement);
}

/**
 * Batch-loads active settlements grouped by `group_id` in a single SQLite query.
 */
export async function getAllGroupSettlementsGroupedLocal(
  groupIds?: string[]
): Promise<Map<string, Settlement[]>> {
  const result = new Map<string, Settlement[]>();
  if (groupIds && groupIds.length === 0) return result;

  const database = await getDatabase();
  const useInClause = groupIds && groupIds.length <= 400;
  const rows = useInClause
    ? await database.getAllAsync<LocalSettlementRow>(
        `SELECT * FROM local_settlements
         WHERE is_deleted = 0 AND group_id IN (${groupIds.map(() => '?').join(',')})
         ORDER BY created_at DESC`,
        groupIds
      )
    : await database.getAllAsync<LocalSettlementRow>(
        `SELECT * FROM local_settlements
         WHERE is_deleted = 0
         ORDER BY created_at DESC`
      );

  const allowedSet = groupIds && !useInClause ? new Set(groupIds) : null;
  for (const row of rows) {
    if (allowedSet && !allowedSet.has(row.group_id)) continue;
    const settlement = rowToSettlement(row);
    const list = result.get(row.group_id);
    if (list) {
      list.push(settlement);
    } else {
      result.set(row.group_id, [settlement]);
    }
  }
  return result;
}

/**
 * Merges remote settlements into SQLite while preserving pending local records.
 */
export async function upsertRemoteSettlements(
  groupId: string,
  remoteSettlements: Settlement[]
): Promise<void> {
  const database = await getDatabase();
  const remoteIds = new Set(remoteSettlements.map((s) => s.id));

  const localRows = await database.getAllAsync<LocalSettlementRow>(
    `SELECT * FROM local_settlements WHERE group_id = ?`,
    [groupId]
  );

  const localMap = new Map<string, LocalSettlementRow>();
  for (const row of localRows) {
    localMap.set(row.id, row);
  }

  const pendingParams: any[][] = [];
  for (const remote of remoteSettlements) {
    const local = localMap.get(remote.id);
    if (local && local.sync_status === 'pending') {
      continue;
    }

    const createdAtMs = parseFirestoreDate(remote.createdAt).getTime();
    const remoteCurrency = remote.currency ? normalizeCurrencyCode(remote.currency) : 'INR';

    // Content-change check: skip SQLite write if all values are already identical
    if (
      local &&
      local.sync_status === 'synced' &&
      local.is_deleted === 0 &&
      local.created_at === createdAtMs &&
      local.amount === remote.amount &&
      local.currency === remoteCurrency &&
      local.status === remote.status &&
      (local.note ?? null) === (remote.note ?? null) &&
      local.from_user_id === remote.fromUserId &&
      local.to_user_id === remote.toUserId
    ) {
      continue;
    }

    pendingParams.push([
      remote.id,
      groupId,
      remote.fromUserId,
      remote.toUserId,
      remote.fromUserName,
      remote.toUserName,
      remote.amount,
      remoteCurrency,
      remote.status,
      remote.note ?? null,
      createdAtMs,
      createdAtMs,
    ]);
  }

  const idsToSoftDelete: string[] = [];
  for (const local of localRows) {
    if (!remoteIds.has(local.id) && local.sync_status === 'synced' && local.is_deleted === 0) {
      idsToSoftDelete.push(local.id);
    }
  }

  if (pendingParams.length === 0 && idsToSoftDelete.length === 0) return;

  await runInTransaction(async (txDb) => {
    for (const params of pendingParams) {
      await txDb.runAsync(
        `INSERT INTO local_settlements (
          id, group_id, from_user_id, to_user_id, from_user_name, to_user_name, amount, currency, status, note, created_at, updated_at, sync_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0)
        ON CONFLICT(id) DO UPDATE SET
          amount = excluded.amount,
          currency = excluded.currency,
          status = excluded.status,
          note = excluded.note,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          sync_status = 'synced',
          is_deleted = 0
        WHERE local_settlements.sync_status != 'pending'
          AND local_settlements.updated_at <= excluded.updated_at`,
        params
      );
    }

    for (const id of idsToSoftDelete) {
      await txDb.runAsync(
        `UPDATE local_settlements SET is_deleted = 1 WHERE id = ?`,
        [id]
      );
    }
  });
}

/**
 * Returns active settlements across all groups the user belongs to or directly participates in.
 */
export async function getAllUserSettlementsLocal(
  uid: string,
  memberGroupIds?: string[]
): Promise<(Settlement & { groupName?: string })[]> {
  if (!uid) return [];
  const database = await getDatabase();
  const groupSet = memberGroupIds ? new Set(memberGroupIds) : null;

  const rows = await database.getAllAsync<LocalSettlementRow & { group_name?: string }>(
    `SELECT s.*, g.name AS group_name
     FROM local_settlements s
     LEFT JOIN local_groups g ON s.group_id = g.id
     WHERE s.is_deleted = 0
     ORDER BY s.created_at DESC`
  );

  const results: (Settlement & { groupName?: string })[] = [];
  for (const r of rows) {
    if (
      r.from_user_id === uid ||
      r.to_user_id === uid ||
      (groupSet && groupSet.has(r.group_id))
    ) {
      results.push({
        ...rowToSettlement(r),
        groupName: r.group_name || 'Group',
      });
    }
  }
  return results;
}
