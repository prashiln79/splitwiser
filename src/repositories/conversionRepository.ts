import * as Crypto from 'expo-crypto';
import { getDatabase } from '../db/sqlite';
import { CurrencyConversionRecord, SyncStatus } from '../types';
import { syncQueue } from '../sync/syncQueue';
import { normalizeCurrencyCode } from '../utils/currency';

export interface LocalConversionRow {
  id: string;
  group_id: string;
  created_by: string;
  source_currency: string;
  target_currency: string;
  source_amount_minor: number;
  target_amount_minor: number;
  exchange_rate: number;
  rate_timestamp: number;
  rate_source: string;
  note: string | null;
  created_at: number;
  sync_status: SyncStatus;
  is_deleted: number;
}

function rowToConversion(row: LocalConversionRow): CurrencyConversionRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    createdBy: row.created_by,
    sourceCurrency: normalizeCurrencyCode(row.source_currency),
    targetCurrency: normalizeCurrencyCode(row.target_currency),
    sourceAmountMinor: row.source_amount_minor,
    targetAmountMinor: row.target_amount_minor,
    exchangeRate: row.exchange_rate,
    rateTimestamp: row.rate_timestamp,
    rateSource: (row.rate_source as any) || 'live',
    note: row.note ?? undefined,
    createdAt: new Date(row.created_at),
    syncStatus: row.sync_status,
    isDeleted: Boolean(row.is_deleted),
  };
}

/**
 * Records an explicit currency conversion in SQLite and enqueues for Firestore sync.
 */
export async function recordConversionLocal(
  groupId: string,
  createdBy: string,
  sourceCurrency: string,
  targetCurrency: string,
  sourceAmountMinor: number,
  targetAmountMinor: number,
  exchangeRate: number,
  rateTimestamp: number,
  rateSource: 'live' | 'cached' | 'offline',
  note?: string
): Promise<CurrencyConversionRecord> {
  const database = await getDatabase();
  const id = Crypto.randomUUID();
  const now = Date.now();
  const from = normalizeCurrencyCode(sourceCurrency);
  const to = normalizeCurrencyCode(targetCurrency);

  const record: CurrencyConversionRecord = {
    id,
    groupId,
    createdBy,
    sourceCurrency: from,
    targetCurrency: to,
    sourceAmountMinor,
    targetAmountMinor,
    exchangeRate,
    rateTimestamp,
    rateSource,
    note,
    createdAt: new Date(now),
    syncStatus: 'pending',
    isDeleted: false,
  };

  await database.runAsync(
    `INSERT INTO local_currency_conversions (
      id, group_id, created_by, source_currency, target_currency,
      source_amount_minor, target_amount_minor, exchange_rate,
      rate_timestamp, rate_source, note, created_at, sync_status, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
    [
      id,
      groupId,
      createdBy,
      from,
      to,
      sourceAmountMinor,
      targetAmountMinor,
      exchangeRate,
      rateTimestamp,
      rateSource,
      note ?? null,
      now,
    ]
  );

  await syncQueue.enqueue('conversion', id, 'RECORD_CONVERSION', {
    id,
    groupId,
    createdBy,
    sourceCurrency: from,
    targetCurrency: to,
    sourceAmountMinor,
    targetAmountMinor,
    exchangeRate,
    rateTimestamp,
    rateSource,
    note: note ?? null,
    createdAt: now,
  });

  return record;
}

/**
 * Retrieves all active conversions for a group.
 */
export async function getGroupConversionsLocal(groupId: string): Promise<CurrencyConversionRecord[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalConversionRow>(
    `SELECT * FROM local_currency_conversions
     WHERE group_id = ? AND is_deleted = 0
     ORDER BY created_at DESC`,
    [groupId]
  );
  return rows.map(rowToConversion);
}

/**
 * Batch-loads active currency conversions across multiple groups in a single SQLite query.
 */
export async function getAllGroupConversionsGroupedLocal(
  groupIds?: string[]
): Promise<Map<string, CurrencyConversionRecord[]>> {
  const result = new Map<string, CurrencyConversionRecord[]>();
  if (groupIds && groupIds.length === 0) return result;

  const database = await getDatabase();
  const rows = groupIds
    ? await database.getAllAsync<LocalConversionRow>(
        `SELECT * FROM local_currency_conversions
         WHERE is_deleted = 0 AND group_id IN (${groupIds.map(() => '?').join(',')})
         ORDER BY created_at DESC`,
        groupIds
      )
    : await database.getAllAsync<LocalConversionRow>(
        `SELECT * FROM local_currency_conversions
         WHERE is_deleted = 0
         ORDER BY created_at DESC`
      );

  for (const row of rows) {
    const conv = rowToConversion(row);
    const list = result.get(row.group_id);
    if (list) {
      list.push(conv);
    } else {
      result.set(row.group_id, [conv]);
    }
  }
  return result;
}

/**
 * Retrieves all active explicit currency conversions involving the user or user's groups.
 */
export async function getAllUserConversionsLocal(
  uid: string,
  memberGroupIds?: string[]
): Promise<(CurrencyConversionRecord & { groupName?: string })[]> {
  if (!uid) return [];
  const database = await getDatabase();
  const groupSet = memberGroupIds ? new Set(memberGroupIds) : null;

  const rows = await database.getAllAsync<LocalConversionRow & { group_name?: string }>(
    `SELECT c.*, g.name AS group_name
     FROM local_currency_conversions c
     LEFT JOIN local_groups g ON c.group_id = g.id
     WHERE c.is_deleted = 0
     ORDER BY c.created_at DESC`
  );

  const results: (CurrencyConversionRecord & { groupName?: string })[] = [];
  for (const row of rows) {
    if (row.created_by === uid || (groupSet && groupSet.has(row.group_id))) {
      results.push({
        ...rowToConversion(row),
        groupName: row.group_name || 'Group',
      });
    }
  }
  return results;
}

