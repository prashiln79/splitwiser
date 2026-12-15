import { CurrencyConversionRecord, Expense, Group, Settlement } from '../types';

export const EMPTY_GROUP_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
export const SETTLED_GROUP_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export interface HomeGroupSettlementStatus {
  isSettled: boolean;
  hasActivity?: boolean;
  lastActivityAt?: Date | string | number | null;
  isLoaded?: boolean;
}

export interface PartitionHomeGroupsOptions {
  searchQuery?: string;
  showHiddenSettled?: boolean;
  nowMs?: number;
  emptyGroupGraceMs?: number;
  settledGroupGraceMs?: number;
}

export interface PartitionHomeGroupsResult {
  orderedGroups: Group[];
  displayedGroups: Group[];
  unsettledGroups: Group[];
  settledGroups: Group[];
  visibleGroups: Group[];
}

function getTimestampMs(value?: Date | string | number | null): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Computes the most recent active transaction timestamp across a group's
 * non-deleted expenses, settlements, and currency conversions.
 */
export function computeLastGroupActivityMs(
  expenses: Array<Pick<Expense, 'createdAt' | 'updatedAt' | 'isDeleted'>>,
  settlements: Array<Pick<Settlement, 'createdAt' | 'isDeleted'>>,
  conversions: Array<Pick<CurrencyConversionRecord, 'createdAt' | 'isDeleted'>> = []
): number | null {
  let latestMs: number | null = null;
  const consider = (ts: number | null) => {
    if (ts !== null && (latestMs === null || ts > latestMs)) {
      latestMs = ts;
    }
  };

  for (const exp of expenses) {
    if (exp.isDeleted) continue;
    consider(getTimestampMs(exp.createdAt));
    consider(getTimestampMs(exp.updatedAt));
  }

  for (const s of settlements) {
    if (s.isDeleted) continue;
    consider(getTimestampMs(s.createdAt));
  }

  for (const conv of conversions) {
    if (conv.isDeleted) continue;
    consider(getTimestampMs(conv.createdAt));
  }

  return latestMs;
}

/**
 * Determines whether a group on the Home screen should be hidden under "settled groups".
 *
 * Rules:
 * - Never hide groups before their local settlement status has loaded (`!status || isLoaded === false`).
 * - Never hide unsettled groups (even if archived — unpaid balances remain visible).
 * - Personal tracker groups stay visible unless explicitly archived.
 * - Archived + settled shared groups are hidden immediately.
 * - Shared groups with prior activity (`hasActivity`) that are now settled up stay visible
 *   for `settledGroupGraceMs` (7 days) after their latest activity before moving to hidden groups.
 * - Brand-new empty shared groups (`!hasActivity`) stay visible for `emptyGroupGraceMs` (7 days)
 *   before being tidied into settled/hidden groups.
 */
export function isGroupHiddenAsSettled(
  group: Group,
  status?: HomeGroupSettlementStatus,
  nowMs: number = Date.now(),
  emptyGroupGraceMs: number = EMPTY_GROUP_GRACE_MS,
  settledGroupGraceMs: number = SETTLED_GROUP_GRACE_MS
): boolean {
  const isPersonal = Boolean(group.type === 'personal' || group.isPersonal);
  const isArchived = Boolean(group.isArchived || group.status === 'archived');

  if (isPersonal) {
    return isArchived;
  }

  // Wait until settlement computation finishes rather than flashing unloaded groups as hidden
  if (!status || status.isLoaded === false) {
    return false;
  }

  // Never hide any group that still has unsettled balances
  if (!status.isSettled) {
    return false;
  }

  // Explicitly archived groups with zero open balance are always hidden
  if (isArchived) {
    return true;
  }

  // Settled groups with activity stay visible during the post-activity grace window
  // instead of vanishing the instant a settlement finishes.
  if (status.hasActivity) {
    const activityMs =
      getTimestampMs(status.lastActivityAt) ??
      getTimestampMs(group.updatedAt) ??
      getTimestampMs(group.createdAt);
    if (activityMs === null) {
      return false;
    }
    return nowMs - activityMs >= settledGroupGraceMs;
  }

  // Brand-new empty shared groups stay visible during the initial grace window
  const createdMs = getTimestampMs(group.createdAt);
  if (createdMs === null) {
    return false;
  }
  return nowMs - createdMs >= emptyGroupGraceMs;
}

/**
 * Resolves the effective activity timestamp (epoch ms) for ordering groups on Home.
 * Prefers the latest active transaction timestamp across expenses, settlements, and
 * conversions (`status.lastActivityAt`), falling back to `group.updatedAt` / `group.createdAt`
 * for groups without transactions yet or while status is still loading.
 */
export function getGroupRecentActivityMs(
  group: Group,
  status?: HomeGroupSettlementStatus
): number {
  const txMs = getTimestampMs(status?.lastActivityAt);
  if (txMs !== null) {
    return txMs;
  }
  return getTimestampMs(group.updatedAt) ?? getTimestampMs(group.createdAt) ?? 0;
}

/**
 * Returns a new array of groups ordered from most recent activity/transaction to oldest.
 * Preserves relative input order on exact timestamp ties.
 */
export function sortHomeGroupsByRecentActivity(
  groups: Group[],
  groupSettlements: Record<string, HomeGroupSettlementStatus> = {}
): Group[] {
  return groups
    .map((group, index) => ({
      group,
      index,
      activityMs: getGroupRecentActivityMs(group, groupSettlements[group.id]),
    }))
    .sort((a, b) => {
      if (b.activityMs !== a.activityMs) {
        return b.activityMs - a.activityMs;
      }
      const fallbackA = getTimestampMs(a.group.updatedAt) ?? getTimestampMs(a.group.createdAt) ?? 0;
      const fallbackB = getTimestampMs(b.group.updatedAt) ?? getTimestampMs(b.group.createdAt) ?? 0;
      if (fallbackB !== fallbackA) {
        return fallbackB - fallbackA;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.group);
}

/**
 * Partitions Home screen groups into active vs hidden-settled buckets and resolves the final visible list.
 * Groups are ordered by most recent transaction/activity first, and active search searches
 * across both active and settled groups so users can find settled trips.
 */
export function partitionHomeGroups(
  groups: Group[],
  groupSettlements: Record<string, HomeGroupSettlementStatus>,
  options: PartitionHomeGroupsOptions = {}
): PartitionHomeGroupsResult {
  const {
    searchQuery = '',
    showHiddenSettled = false,
    nowMs = Date.now(),
    emptyGroupGraceMs = EMPTY_GROUP_GRACE_MS,
    settledGroupGraceMs = SETTLED_GROUP_GRACE_MS,
  } = options;

  const orderedGroups = sortHomeGroupsByRecentActivity(groups, groupSettlements);
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const displayedGroups = trimmedQuery
    ? orderedGroups.filter((g) => (g.name || '').toLowerCase().includes(trimmedQuery))
    : orderedGroups;

  const unsettledGroups: Group[] = [];
  const settledGroups: Group[] = [];

  for (const group of displayedGroups) {
    if (
      isGroupHiddenAsSettled(
        group,
        groupSettlements[group.id],
        nowMs,
        emptyGroupGraceMs,
        settledGroupGraceMs
      )
    ) {
      settledGroups.push(group);
    } else {
      unsettledGroups.push(group);
    }
  }

  const visibleGroups = trimmedQuery
    ? displayedGroups
    : showHiddenSettled
    ? [...unsettledGroups, ...settledGroups]
    : unsettledGroups;

  return {
    orderedGroups,
    displayedGroups,
    unsettledGroups,
    settledGroups,
    visibleGroups,
  };
}
