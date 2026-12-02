import { getDatabase, runInTransaction } from '../db/sqlite';
import {
  BudgetPeriodType,
  CategoryBudgetAllocation,
  GroupBudget,
  SyncStatus,
} from '../types';
import { getLocalGroupById, getLocalGroupMembers } from './groupRepository';
import { syncQueue } from '../sync/syncQueue';
import {
  canUserManageGroupBudget,
  DEFAULT_BUDGET_WARNING_THRESHOLDS,
  normalizeDateEnd,
  normalizeDateStart,
  validateBudgetInput,
} from '../utils/budgetCalculator';
import { normalizeCurrencyCode } from '../utils/currency';
import { getMainCategoryForLegacy } from '../services/categoryDetector/hierarchy';

export interface LocalGroupBudgetRow {
  id: string;
  group_id: string;
  amount: number;
  currency: string;
  period_type: BudgetPeriodType;
  start_date: number;
  end_date: number | null;
  category_budgets_json: string;
  warning_thresholds_json: string;
  created_by: string;
  updated_by: string | null;
  created_at: number;
  updated_at: number;
  sync_status: SyncStatus;
  is_deleted: number;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToGroupBudget(row: LocalGroupBudgetRow): GroupBudget {
  return {
    id: row.id,
    groupId: row.group_id,
    amount: row.amount,
    currency: normalizeCurrencyCode(row.currency || 'INR'),
    periodType: (row.period_type || 'monthly') as BudgetPeriodType,
    startDate: new Date(row.start_date),
    endDate: row.end_date ? new Date(row.end_date) : undefined,
    categoryBudgets: safeParseJson<CategoryBudgetAllocation[]>(row.category_budgets_json, []),
    warningThresholds: safeParseJson<number[]>(
      row.warning_thresholds_json,
      DEFAULT_BUDGET_WARNING_THRESHOLDS
    ),
    createdBy: row.created_by,
    updatedBy: row.updated_by ?? undefined,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    syncStatus: row.sync_status,
    isDeleted: Boolean(row.is_deleted),
  };
}

/**
 * Deterministic ID per group ensures concurrent offline budget edits converge
 * cleanly onto the same budget record via LWW timestamp merge rather than duplicating.
 */
export function getDeterministicBudgetId(groupId: string): string {
  return `budget_${groupId}`;
}

export async function getGroupBudgetLocal(groupId: string): Promise<GroupBudget | null> {
  const database = await getDatabase();
  const row = await database.getFirstAsync<LocalGroupBudgetRow>(
    `SELECT * FROM local_group_budgets
     WHERE group_id = ? AND is_deleted = 0
     ORDER BY updated_at DESC
     LIMIT 1`,
    [groupId]
  );
  return row ? rowToGroupBudget(row) : null;
}

export async function getAllActiveGroupBudgetsLocal(): Promise<GroupBudget[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalGroupBudgetRow>(
    `SELECT * FROM local_group_budgets
     WHERE is_deleted = 0
     ORDER BY updated_at DESC`
  );
  // Keep latest active budget per group
  const byGroup = new Map<string, GroupBudget>();
  for (const r of rows) {
    if (!byGroup.has(r.group_id)) {
      byGroup.set(r.group_id, rowToGroupBudget(r));
    }
  }
  return Array.from(byGroup.values());
}

export interface SaveGroupBudgetInput {
  groupId: string;
  amount: number;
  currency: string;
  periodType: BudgetPeriodType;
  startDate: Date;
  endDate?: Date;
  categoryBudgets?: CategoryBudgetAllocation[];
  warningThresholds?: number[];
}

/**
 * Validates permissions and financial bounds in the persistence layer,
 * writes the budget locally in SQLite (works offline), and enqueues Firestore sync.
 */
export async function saveGroupBudgetLocal(
  input: SaveGroupBudgetInput,
  actorUserId: string
): Promise<GroupBudget> {
  const [group, members] = await Promise.all([
    getLocalGroupById(input.groupId),
    getLocalGroupMembers(input.groupId),
  ]);

  const permCheck = canUserManageGroupBudget(group, members, actorUserId);
  if (!permCheck.allowed) {
    throw new Error(permCheck.reason || 'Permission denied to manage group budget.');
  }

  const normalizedCategoryBudgets: CategoryBudgetAllocation[] = (input.categoryBudgets || [])
    .filter((c) => c.amount > 0)
    .map((c) => ({
      category: getMainCategoryForLegacy(c.category),
      amount: c.amount,
    }));

  const normalizedThresholds =
    input.warningThresholds && input.warningThresholds.length > 0
      ? Array.from(new Set(input.warningThresholds.filter((n) => n > 0 && n <= 200))).sort(
          (a, b) => a - b
        )
      : [...DEFAULT_BUDGET_WARNING_THRESHOLDS];

  const validation = validateBudgetInput({
    amount: input.amount,
    currency: input.currency,
    periodType: input.periodType,
    startDate: input.startDate,
    endDate: input.endDate,
    categoryBudgets: normalizedCategoryBudgets,
    warningThresholds: normalizedThresholds,
  });

  if (!validation.isValid) {
    throw new Error(validation.errorMessage || 'Invalid group budget details.');
  }

  const database = await getDatabase();
  const existingRow = await database.getFirstAsync<LocalGroupBudgetRow>(
    `SELECT * FROM local_group_budgets WHERE group_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [input.groupId]
  );

  const id = existingRow?.id || getDeterministicBudgetId(input.groupId);
  const now = Date.now();
  const createdAtMs = existingRow && !existingRow.is_deleted ? existingRow.created_at : now;
  const createdBy = existingRow && !existingRow.is_deleted ? existingRow.created_by : actorUserId;

  const startMs = normalizeDateStart(input.startDate).getTime();
  const endMs =
    input.periodType === 'trip' || input.periodType === 'custom'
      ? normalizeDateEnd(input.endDate || input.startDate).getTime()
      : null;

  const normCurr = normalizeCurrencyCode(input.currency);

  const budget: GroupBudget = {
    id,
    groupId: input.groupId,
    amount: input.amount,
    currency: normCurr,
    periodType: input.periodType,
    startDate: new Date(startMs),
    endDate: endMs ? new Date(endMs) : undefined,
    categoryBudgets: normalizedCategoryBudgets,
    warningThresholds: normalizedThresholds,
    createdBy,
    updatedBy: actorUserId,
    createdAt: new Date(createdAtMs),
    updatedAt: new Date(now),
    syncStatus: 'pending',
    isDeleted: false,
  };

  await database.runAsync(
    `INSERT INTO local_group_budgets (
      id, group_id, amount, currency, period_type, start_date, end_date,
      category_budgets_json, warning_thresholds_json, created_by, updated_by,
      created_at, updated_at, sync_status, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)
    ON CONFLICT(id) DO UPDATE SET
      amount = excluded.amount,
      currency = excluded.currency,
      period_type = excluded.period_type,
      start_date = excluded.start_date,
      end_date = excluded.end_date,
      category_budgets_json = excluded.category_budgets_json,
      warning_thresholds_json = excluded.warning_thresholds_json,
      updated_by = excluded.updated_by,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      sync_status = 'pending',
      is_deleted = 0`,
    [
      id,
      input.groupId,
      input.amount,
      normCurr,
      input.periodType,
      startMs,
      endMs,
      JSON.stringify(normalizedCategoryBudgets),
      JSON.stringify(normalizedThresholds),
      createdBy,
      actorUserId,
      createdAtMs,
      now,
    ]
  );

  // Clear previously alerted thresholds when budget config/amount changes so thresholds re-evaluate accurately
  await database.runAsync(`DELETE FROM local_budget_alert_states WHERE budget_id = ?`, [id]);

  await syncQueue.enqueue('budget', id, 'SAVE_BUDGET', {
    id,
    groupId: input.groupId,
    amount: input.amount,
    currency: normCurr,
    periodType: input.periodType,
    startDate: startMs,
    endDate: endMs,
    categoryBudgets: normalizedCategoryBudgets,
    warningThresholds: normalizedThresholds,
    createdBy,
    updatedBy: actorUserId,
    createdAt: createdAtMs,
    updatedAt: now,
  });

  return budget;
}

/**
 * Soft-deletes a group budget locally (with persistence-layer permission check)
 * and enqueues tombstone synchronization.
 */
export async function deleteGroupBudgetLocal(
  groupId: string,
  budgetId: string,
  actorUserId: string
): Promise<void> {
  const [group, members] = await Promise.all([
    getLocalGroupById(groupId),
    getLocalGroupMembers(groupId),
  ]);

  const permCheck = canUserManageGroupBudget(group, members, actorUserId);
  if (!permCheck.allowed) {
    throw new Error(permCheck.reason || 'Permission denied to delete group budget.');
  }

  const database = await getDatabase();
  const now = Date.now();

  await database.runAsync(
    `UPDATE local_group_budgets
     SET is_deleted = 1, sync_status = 'pending', updated_by = ?, updated_at = ?
     WHERE id = ? AND group_id = ?`,
    [actorUserId, now, budgetId, groupId]
  );

  await database.runAsync(`DELETE FROM local_budget_alert_states WHERE budget_id = ?`, [budgetId]);

  await syncQueue.enqueue('budget', budgetId, 'DELETE_BUDGET', {
    id: budgetId,
    groupId,
    updatedBy: actorUserId,
    updatedAt: now,
  });
}

/**
 * Merges remote Firestore budget documents into local SQLite while protecting
 * pending offline writes and newer local mutations.
 */
export async function upsertRemoteBudgets(
  groupId: string,
  remoteBudgets: GroupBudget[]
): Promise<void> {
  if (remoteBudgets.length === 0) return;
  const database = await getDatabase();
  const localRows = await database.getAllAsync<LocalGroupBudgetRow>(
    `SELECT * FROM local_group_budgets WHERE group_id = ?`,
    [groupId]
  );
  const localMap = new Map(localRows.map((r) => [r.id, r]));

  const pendingParams: any[][] = [];
  for (const b of remoteBudgets) {
    const local = localMap.get(b.id);
    if (local && local.sync_status === 'pending') {
      continue;
    }

    const updatedAtMs = b.updatedAt ? new Date(b.updatedAt).getTime() : Date.now();
    if (local && local.updated_at > updatedAtMs) {
      continue;
    }

    const startMs = new Date(b.startDate).getTime();
    const endMs = b.endDate ? new Date(b.endDate).getTime() : null;
    const createdAtMs = b.createdAt ? new Date(b.createdAt).getTime() : updatedAtMs;
    const isDeletedInt = b.isDeleted ? 1 : 0;
    const currencyCode = normalizeCurrencyCode(b.currency || 'INR');
    const categoryBudgetsJson = JSON.stringify(b.categoryBudgets || []);
    const warningThresholdsJson = JSON.stringify(
      b.warningThresholds || DEFAULT_BUDGET_WARNING_THRESHOLDS
    );

    if (
      local &&
      local.sync_status === 'synced' &&
      local.updated_at === updatedAtMs &&
      local.is_deleted === isDeletedInt &&
      local.amount === b.amount &&
      local.currency === currencyCode &&
      local.period_type === b.periodType &&
      local.start_date === startMs &&
      (local.end_date ?? null) === endMs &&
      local.category_budgets_json === categoryBudgetsJson &&
      local.warning_thresholds_json === warningThresholdsJson
    ) {
      continue;
    }

    pendingParams.push([
      b.id,
      groupId,
      b.amount,
      currencyCode,
      b.periodType,
      startMs,
      endMs,
      categoryBudgetsJson,
      warningThresholdsJson,
      b.createdBy,
      b.updatedBy ?? null,
      createdAtMs,
      updatedAtMs,
      isDeletedInt,
    ]);
  }

  if (pendingParams.length === 0) return;

  await runInTransaction(async (txDb) => {
    for (const params of pendingParams) {
      await txDb.runAsync(
        `INSERT INTO local_group_budgets (
          id, group_id, amount, currency, period_type, start_date, end_date,
          category_budgets_json, warning_thresholds_json, created_by, updated_by,
          created_at, updated_at, sync_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?)
        ON CONFLICT(id) DO UPDATE SET
          amount = excluded.amount,
          currency = excluded.currency,
          period_type = excluded.period_type,
          start_date = excluded.start_date,
          end_date = excluded.end_date,
          category_budgets_json = excluded.category_budgets_json,
          warning_thresholds_json = excluded.warning_thresholds_json,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at,
          sync_status = 'synced',
          is_deleted = excluded.is_deleted
        WHERE local_group_budgets.sync_status != 'pending'
          AND local_group_budgets.updated_at <= excluded.updated_at`,
        params
      );
    }
  });
}

export async function getNotifiedBudgetThresholds(
  budgetId: string,
  periodKey: string
): Promise<number[]> {
  try {
    const database = await getDatabase();
    const rows = await database.getAllAsync<{ threshold: number }>(
      `SELECT threshold FROM local_budget_alert_states
       WHERE budget_id = ? AND period_key = ?`,
      [budgetId, periodKey]
    );
    return rows.map((r) => r.threshold);
  } catch {
    return [];
  }
}

export async function markBudgetThresholdsNotified(
  budgetId: string,
  periodKey: string,
  thresholds: number[]
): Promise<void> {
  if (thresholds.length === 0) return;
  try {
    const database = await getDatabase();
    const now = Date.now();
    for (const t of thresholds) {
      await database.runAsync(
        `INSERT OR IGNORE INTO local_budget_alert_states (budget_id, period_key, threshold, notified_at)
         VALUES (?, ?, ?, ?)`,
        [budgetId, periodKey, t, now]
      );
    }
  } catch (e) {
    console.warn('[BudgetRepo] Failed to mark threshold alert state:', e);
  }
}
