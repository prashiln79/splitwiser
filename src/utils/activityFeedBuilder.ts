import {
  CurrencyConversionRecord,
  Expense,
  ExpenseComment,
  Group,
  GroupActivity,
  InAppNotification,
  Settlement,
} from '../types';
import { formatCurrency, fromMinorUnit, normalizeCurrencyCode } from './currency';
import {
  getCurrencyMinUnit,
  getUserNetImpactInExpense,
  parseExpensePayers,
} from './balanceCalculator';
import { buildCommentActivityPreview, resolveCommentAuthorName } from './commentUtils';

export type ActivityFilterCategory = 'all' | 'expenses' | 'settlements' | 'events' | 'deleted';

export type ActivitySourceKind =
  | 'expense'
  | 'settlement'
  | 'conversion'
  | 'comment'
  | 'group_activity'
  | 'notification';

export type ActivityEventKind =
  | 'expense_transaction'
  | 'expense_updated'
  | 'expense_deleted'
  | 'expense_comment'
  | 'settlement_recorded'
  | 'conversion_recorded'
  | 'group_event'
  | 'member_event'
  | 'budget_event'
  | 'reminder';

export interface ActivityTimelineEntry {
  id: string;
  eventKind: ActivityEventKind;
  sourceKind: ActivitySourceKind;
  /** True for persisted audit logs, notifications, settlements, conversions & soft-deletions; false for raw expense rows rendered directly as transactions. */
  isPersistedEvent: boolean;
  title: string;
  subtitle: string;
  badgeLabel?: string;
  groupId?: string;
  groupName?: string;
  isPersonal?: boolean;
  timestampMs: number;
  amount?: number;
  currency?: string;
  userImpact?: 'lent' | 'borrowed' | 'paid' | 'personal' | 'neutral';
  userImpactAmount?: number;
  actorName?: string;
  syncStatus?: 'pending' | 'syncing' | 'synced' | 'failed';
  expenseId?: string;
  expense?: Expense;
  settlement?: Settlement;
  conversion?: CurrencyConversionRecord;
  searchableText: string;
}

export interface FlattenedActivityRow {
  type: 'header' | 'item';
  key: string;
  title?: string;
  count?: number;
  item?: ActivityTimelineEntry;
}

export interface BuildActivityTimelineInput {
  currentUserId: string;
  expenses?: (Expense & { groupName?: string; isPersonal?: boolean })[];
  settlements?: (Settlement & { groupName?: string })[];
  conversions?: (CurrencyConversionRecord & { groupName?: string })[];
  comments?: (ExpenseComment & {
    groupId?: string;
    groupName?: string;
    expenseDescription?: string;
    isPersonal?: boolean;
  })[];
  groupActivities?: GroupActivity[];
  notifications?: InAppNotification[];
  groupsById?: Map<string, Pick<Group, 'id' | 'name' | 'type' | 'isPersonal'>>;
  memberNameMap?: Map<string, string>;
}

function toTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  if (typeof (val as any)?.toMillis === 'function') return (val as any).toMillis();
  if (typeof (val as any)?.toDate === 'function') return (val as any).toDate().getTime();
  if (typeof (val as any)?.seconds === 'number') return (val as any).seconds * 1000;
  const parsed = new Date(val as string).getTime();
  return isNaN(parsed) ? 0 : parsed;
}

function resolveActorName(
  uid: string | undefined,
  currentUserId: string,
  memberNameMap?: Map<string, string>,
  fallback?: string
): string {
  if (uid && uid === currentUserId) return 'You';
  if (uid && memberNameMap?.has(uid)) {
    return memberNameMap.get(uid)!;
  }
  if (fallback && !/^[a-zA-Z0-9_-]{20,}$/.test(fallback.trim())) {
    return fallback.trim();
  }
  return 'A member';
}

const GROUP_ACTIVITY_KIND_MAP: Record<
  string,
  { eventKind: ActivityEventKind; badgeLabel: string }
> = {
  budget_created: { eventKind: 'budget_event', badgeLabel: 'Budget' },
  budget_updated: { eventKind: 'budget_event', badgeLabel: 'Budget' },
  budget_deleted: { eventKind: 'budget_event', badgeLabel: 'Budget' },
  member_added: { eventKind: 'member_event', badgeLabel: 'Member' },
  member_removed: { eventKind: 'member_event', badgeLabel: 'Member' },
  member_role_changed: { eventKind: 'member_event', badgeLabel: 'Member' },
  reminder_sent: { eventKind: 'reminder', badgeLabel: 'Reminder' },
};

function buildNotificationSubtitle(
  notif: InAppNotification,
  actor: string,
  groupName?: string
): { eventKind: ActivityEventKind; title: string; subtitle: string; badgeLabel: string } | null {
  const desc = notif.params?.expenseDescription || '';
  const amt = notif.params?.amountFormatted || '';
  const grpPrefix = groupName ? `${groupName} · ` : '';

  switch (notif.type) {
    case 'expense_updated':
      return {
        eventKind: 'expense_updated',
        title: desc ? `Updated "${desc}"` : 'Expense updated',
        subtitle: `${grpPrefix}${actor} updated${amt ? ` (${amt})` : ''}`,
        badgeLabel: 'Edited',
      };
    case 'expense_deleted':
    case 'expense_restored':
      return {
        eventKind: notif.type === 'expense_deleted' ? 'expense_deleted' : 'group_event',
        title: desc || 'Deleted expense',
        subtitle: `${grpPrefix}${actor} ${notif.type === 'expense_deleted' ? 'deleted' : 'restored'} expense`,
        badgeLabel: notif.type === 'expense_deleted' ? 'Deleted' : 'Restored',
      };
    case 'expense_comment':
      return {
        eventKind: 'expense_comment',
        title: desc ? `Comment on "${desc}"` : 'Expense comment',
        subtitle: `${grpPrefix}${actor}${notif.params?.note ? `: "${notif.params.note}"` : ' commented'}`,
        badgeLabel: 'Comment',
      };
    case 'member_joined':
    case 'member_removed':
      return {
        eventKind: 'member_event',
        title: notif.type === 'member_joined' ? 'Member joined' : 'Member removed',
        subtitle: `${grpPrefix}${actor}`,
        badgeLabel: 'Member',
      };
    case 'group_updated':
      return {
        eventKind: 'group_event',
        title: 'Group settings updated',
        subtitle: `${grpPrefix}${actor} updated group details`,
        badgeLabel: 'Group',
      };
    case 'payment_reminder':
    case 'scheduled_reminder':
      return {
        eventKind: 'reminder',
        title: 'Payment reminder',
        subtitle: `${grpPrefix}${actor}${amt ? ` · ${amt}` : ''}`,
        badgeLabel: 'Reminder',
      };
    default:
      return null;
  }
}

/**
 * Builds a unified, deduplicated chronological activity timeline from real
 * local SQLite records (expenses, soft-deletes, settlements, conversions) and
 * persisted group activity/notification events without fabricating history.
 */
export function buildActivityTimeline(input: BuildActivityTimelineInput): ActivityTimelineEntry[] {
  const {
    currentUserId,
    expenses = [],
    settlements = [],
    conversions = [],
    comments = [],
    groupActivities = [],
    notifications = [],
    groupsById,
    memberNameMap,
  } = input;

  const entries: ActivityTimelineEntry[] = [];
  const activeExpenseIds = new Set<string>();
  const deletedExpenseIds = new Set<string>();
  const activeSettlementIds = new Set<string>();
  const activeCommentIds = new Set<string>();
  const activeCommentFingerprints = new Set<string>();
  const expensesById = new Map<string, Expense & { groupName?: string; isPersonal?: boolean }>();
  for (const exp of expenses) {
    expensesById.set(exp.id, exp);
  }

  // 1. Expenses (active transactions + locally persisted soft-deleted rows)
  for (const exp of expenses) {
    const grp = groupsById?.get(exp.groupId);
    const groupName = exp.groupName || grp?.name || 'Group';
    const isPersonal = Boolean(exp.isPersonal || grp?.isPersonal || grp?.type === 'personal');
    const currency = normalizeCurrencyCode(exp.currency || 'INR');
    const formattedAmt = formatCurrency(exp.amount, currency);

    const payers = parseExpensePayers(exp);
    const payerLabel =
      payers.length > 1
        ? `${payers.length} people`
        : resolveActorName(payers[0]?.userId || exp.paidBy, currentUserId, memberNameMap);

    if (exp.isDeleted) {
      deletedExpenseIds.add(exp.id);
      const ts = toTimestampMs(exp.updatedAt) || toTimestampMs(exp.createdAt);
      const subtitle = `${isPersonal ? 'Personal' : groupName} · ${formattedAmt} · Deleted`;
      entries.push({
        id: `exp_del_${exp.id}`,
        eventKind: 'expense_deleted',
        sourceKind: 'expense',
        isPersistedEvent: true,
        title: exp.description || 'Deleted expense',
        subtitle,
        badgeLabel: 'Deleted',
        groupId: exp.groupId,
        groupName,
        isPersonal,
        timestampMs: ts,
        amount: exp.amount,
        currency,
        userImpact: 'neutral',
        actorName: payerLabel,
        syncStatus: exp.syncStatus,
        expenseId: exp.id,
        expense: exp,
        searchableText: `${exp.description} ${groupName} ${currency} ${exp.amount} ${payerLabel} deleted`.toLowerCase(),
      });
      continue;
    }

    activeExpenseIds.add(exp.id);
    const ts = toTimestampMs(exp.createdAt);
    const { paid: myPaid, net } = currentUserId
      ? getUserNetImpactInExpense(exp, currentUserId)
      : { paid: 0, net: 0 };
    const minUnit = getCurrencyMinUnit(currency);

    let userImpact: ActivityTimelineEntry['userImpact'] = 'neutral';
    let userImpactAmount = 0;
    if (isPersonal) {
      userImpact = 'personal';
      userImpactAmount = exp.amount;
    } else if (net >= minUnit) {
      userImpact = 'lent';
      userImpactAmount = net;
    } else if (net <= -minUnit) {
      userImpact = 'borrowed';
      userImpactAmount = Math.abs(net);
    } else if (myPaid >= minUnit) {
      userImpact = 'paid';
      userImpactAmount = myPaid;
    }

    const subtitle = isPersonal
      ? `Personal · You recorded ${formattedAmt}`
      : `${groupName} · ${payerLabel} paid ${formattedAmt}`;

    entries.push({
      id: `exp_${exp.id}`,
      eventKind: 'expense_transaction',
      sourceKind: 'expense',
      isPersistedEvent: false,
      title: exp.description || 'Expense',
      subtitle,
      badgeLabel: isPersonal ? 'Personal' : undefined,
      groupId: exp.groupId,
      groupName,
      isPersonal,
      timestampMs: ts,
      amount: exp.amount,
      currency,
      userImpact,
      userImpactAmount,
      actorName: payerLabel,
      syncStatus: exp.syncStatus,
      expenseId: exp.id,
      expense: exp,
      searchableText: `${exp.description} ${groupName} ${currency} ${exp.amount} ${payerLabel} ${isPersonal ? 'personal' : 'shared'}`.toLowerCase(),
    });
  }

  // 2. Settlements (actual persisted repayment records)
  for (const s of settlements) {
    if (s.isDeleted) continue;
    activeSettlementIds.add(s.id);
    const grp = groupsById?.get(s.groupId);
    const groupName = s.groupName || grp?.name || 'Group';
    const currency = normalizeCurrencyCode(s.currency || 'INR');
    const formattedAmt = formatCurrency(s.amount, currency);
    const fromName = resolveActorName(s.fromUserId, currentUserId, memberNameMap, s.fromUserName);
    const toName = resolveActorName(s.toUserId, currentUserId, memberNameMap, s.toUserName);
    const ts = toTimestampMs(s.createdAt);

    let userImpact: ActivityTimelineEntry['userImpact'] = 'neutral';
    if (s.fromUserId === currentUserId) userImpact = 'paid';
    else if (s.toUserId === currentUserId) userImpact = 'lent';

    entries.push({
      id: `set_${s.id}`,
      eventKind: 'settlement_recorded',
      sourceKind: 'settlement',
      isPersistedEvent: true,
      title: `${fromName} paid ${toName}`,
      subtitle: `${groupName}${s.note ? ` · ${s.note}` : ''}`,
      badgeLabel: 'Settled',
      groupId: s.groupId,
      groupName,
      timestampMs: ts,
      amount: s.amount,
      currency,
      userImpact,
      userImpactAmount: s.amount,
      actorName: fromName,
      syncStatus: s.syncStatus,
      settlement: s,
      searchableText: `${fromName} ${toName} ${groupName} ${currency} ${s.amount} ${s.note || ''} settled settlement payment`.toLowerCase(),
    });
  }

  // 3. Explicit Currency Conversions
  for (const conv of conversions) {
    if (conv.isDeleted) continue;
    const grp = groupsById?.get(conv.groupId);
    const groupName = conv.groupName || grp?.name || 'Group';
    const srcCurr = normalizeCurrencyCode(conv.sourceCurrency);
    const tgtCurr = normalizeCurrencyCode(conv.targetCurrency);
    const srcAmt = fromMinorUnit(conv.sourceAmountMinor, srcCurr);
    const tgtAmt = fromMinorUnit(conv.targetAmountMinor, tgtCurr);
    const actor = resolveActorName(conv.createdBy, currentUserId, memberNameMap);
    const ts = toTimestampMs(conv.createdAt);

    entries.push({
      id: `conv_${conv.id}`,
      eventKind: 'conversion_recorded',
      sourceKind: 'conversion',
      isPersistedEvent: true,
      title: `${formatCurrency(srcAmt, srcCurr)} → ${formatCurrency(tgtAmt, tgtCurr)}`,
      subtitle: `${groupName} · ${actor} converted balance${conv.note ? ` · ${conv.note}` : ''}`,
      badgeLabel: 'Converted',
      groupId: conv.groupId,
      groupName,
      timestampMs: ts,
      amount: tgtAmt,
      currency: tgtCurr,
      userImpact: 'neutral',
      actorName: actor,
      syncStatus: conv.syncStatus,
      conversion: conv,
      searchableText: `${srcCurr} ${tgtCurr} ${groupName} ${actor} ${conv.note || ''} conversion converted`.toLowerCase(),
    });
  }

  // 4. Persisted Group Audit Events (activityService)
  for (const act of groupActivities) {
    const grp = groupsById?.get(act.groupId);
    const groupName = grp?.name || 'Group';
    const mapped = GROUP_ACTIVITY_KIND_MAP[act.action] || {
      eventKind: 'group_event' as ActivityEventKind,
      badgeLabel: 'Group',
    };
    const actor = resolveActorName(act.actorId, currentUserId, memberNameMap, act.actorName);
    const ts = toTimestampMs(act.createdAt);

    entries.push({
      id: `gact_${act.id}`,
      eventKind: mapped.eventKind,
      sourceKind: 'group_activity',
      isPersistedEvent: true,
      title: act.description || 'Group update',
      subtitle: `${groupName} · ${actor}`,
      badgeLabel: mapped.badgeLabel,
      groupId: act.groupId,
      groupName,
      timestampMs: ts,
      actorName: actor,
      searchableText: `${act.description} ${act.action} ${groupName} ${actor}`.toLowerCase(),
    });
  }

  // 4b. Synced & Local Expense Comments
  for (const c of comments) {
    if (c.isDeleted) continue;
    const linkedExp = expensesById.get(c.expenseId);
    if (linkedExp?.isDeleted) continue;

    const resolvedGroupId = c.groupId || linkedExp?.groupId;
    const grp = resolvedGroupId ? groupsById?.get(resolvedGroupId) : undefined;
    const groupName = c.groupName || grp?.name || 'Group';
    const isPersonal = Boolean(
      c.isPersonal || linkedExp?.isPersonal || grp?.isPersonal || grp?.type === 'personal'
    );
    const expDesc = c.expenseDescription || linkedExp?.description || '';
    const actor = resolveActorName(
      c.userId,
      currentUserId,
      memberNameMap,
      resolveCommentAuthorName(c.userName)
    );
    const preview = buildCommentActivityPreview(c.text);
    const ts = toTimestampMs(c.createdAt);

    activeCommentIds.add(c.id);
    activeCommentFingerprints.add(`${c.expenseId}:${c.userId}:${preview}`);

    entries.push({
      id: `cmt_${c.id}`,
      eventKind: 'expense_comment',
      sourceKind: 'comment',
      isPersistedEvent: true,
      title: expDesc ? `Comment on "${expDesc}"` : 'Expense comment',
      subtitle: `${isPersonal ? 'Personal' : groupName} · ${actor}: "${preview}"`,
      badgeLabel: isPersonal ? 'Note' : 'Comment',
      groupId: resolvedGroupId,
      groupName,
      isPersonal,
      timestampMs: ts,
      actorName: actor,
      syncStatus: c.syncStatus,
      expenseId: c.expenseId,
      expense: linkedExp && !linkedExp.isDeleted ? linkedExp : undefined,
      searchableText: `${c.text} ${expDesc} ${groupName} ${actor} comment`.toLowerCase(),
    });
  }

  // 5. Persisted In-App Notifications (only events not duplicated by SQLite rows)
  for (const notif of notifications) {
    if (notif.type === 'expense_created' && notif.expenseId && activeExpenseIds.has(notif.expenseId)) {
      continue;
    }
    if (notif.type === 'settlement_created' && notif.settlementId && activeSettlementIds.has(notif.settlementId)) {
      continue;
    }
    if (notif.type === 'expense_deleted' && notif.expenseId && deletedExpenseIds.has(notif.expenseId)) {
      continue;
    }
    if (notif.type === 'expense_comment') {
      const commentId = notif.params?.commentId;
      const preview = buildCommentActivityPreview(notif.params?.note || '');
      const fp = `${notif.expenseId || ''}:${notif.actorId}:${preview}`;
      if ((commentId && activeCommentIds.has(commentId)) || activeCommentFingerprints.has(fp)) {
        continue;
      }
    }

    const grp = notif.groupId ? groupsById?.get(notif.groupId) : undefined;
    const groupName = notif.groupName || grp?.name;
    const actor = resolveActorName(notif.actorId, currentUserId, memberNameMap, notif.actorName);
    const resolved = buildNotificationSubtitle(notif, actor, groupName);
    if (!resolved) continue;

    const linkedExp = notif.expenseId ? expensesById.get(notif.expenseId) : undefined;
    const ts = toTimestampMs(notif.createdAt);
    entries.push({
      id: `notif_${notif.id}`,
      eventKind: resolved.eventKind,
      sourceKind: 'notification',
      isPersistedEvent: true,
      title: resolved.title,
      subtitle: resolved.subtitle,
      badgeLabel: resolved.badgeLabel,
      groupId: notif.groupId,
      groupName,
      timestampMs: ts,
      currency: notif.params?.currency ? normalizeCurrencyCode(notif.params.currency) : undefined,
      actorName: actor,
      expenseId: notif.expenseId,
      expense: linkedExp && !linkedExp.isDeleted ? linkedExp : undefined,
      searchableText: `${resolved.title} ${resolved.subtitle} ${groupName || ''} ${actor}`.toLowerCase(),
    });
  }

  // Sort strictly descending by timestamp (deterministic tie-breaker by id)
  entries.sort((a, b) => b.timestampMs - a.timestampMs || a.id.localeCompare(b.id));
  return entries;
}

export function filterActivityTimeline(
  entries: ActivityTimelineEntry[],
  options: {
    filter?: ActivityFilterCategory;
    groupId?: string | null;
    searchQuery?: string;
  }
): ActivityTimelineEntry[] {
  const { filter = 'all', groupId, searchQuery } = options;
  const q = (searchQuery || '').trim().toLowerCase();

  return entries.filter((item) => {
    if (groupId && item.groupId !== groupId) return false;

    if (filter === 'expenses') {
      if (item.eventKind !== 'expense_transaction' && item.eventKind !== 'expense_updated') {
        return false;
      }
    } else if (filter === 'settlements') {
      if (item.eventKind !== 'settlement_recorded' && item.eventKind !== 'conversion_recorded') {
        return false;
      }
    } else if (filter === 'events') {
      if (
        item.eventKind !== 'group_event' &&
        item.eventKind !== 'member_event' &&
        item.eventKind !== 'budget_event' &&
        item.eventKind !== 'reminder' &&
        item.eventKind !== 'expense_updated' &&
        item.eventKind !== 'expense_comment'
      ) {
        return false;
      }
    } else if (filter === 'deleted') {
      if (item.eventKind !== 'expense_deleted') return false;
    }

    if (q.length > 0 && !item.searchableText.includes(q)) {
      return false;
    }

    return true;
  });
}

/**
 * Groups chronologically sorted ActivityTimelineEntry items into Today / Yesterday /
 * Month-Year section buckets flattened cleanly for virtualized FlatList rendering.
 */
export function groupActivityTimelineByDate(
  entries: ActivityTimelineEntry[],
  now: Date = new Date()
): FlattenedActivityRow[] {
  if (entries.length === 0) return [];

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  const sections: Array<{ key: string; title: string; items: ActivityTimelineEntry[] }> = [];
  const sectionByKey = new Map<string, { key: string; title: string; items: ActivityTimelineEntry[] }>();

  for (const entry of entries) {
    let secKey: string;
    let secTitle: string;

    if (entry.timestampMs >= startOfToday) {
      secKey = 'today';
      secTitle = 'Today';
    } else if (entry.timestampMs >= startOfYesterday) {
      secKey = 'yesterday';
      secTitle = 'Yesterday';
    } else {
      const d = new Date(entry.timestampMs);
      secKey = `m_${d.getFullYear()}_${d.getMonth()}`;
      secTitle = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }

    let bucket = sectionByKey.get(secKey);
    if (!bucket) {
      bucket = { key: secKey, title: secTitle, items: [] };
      sectionByKey.set(secKey, bucket);
      sections.push(bucket);
    }
    bucket.items.push(entry);
  }

  const flattened: FlattenedActivityRow[] = [];
  for (const sec of sections) {
    flattened.push({
      type: 'header',
      key: `hdr_${sec.key}`,
      title: sec.title,
      count: sec.items.length,
    });
    for (const item of sec.items) {
      flattened.push({
        type: 'item',
        key: item.id,
        item,
      });
    }
  }
  return flattened;
}
