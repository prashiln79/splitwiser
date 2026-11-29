import { Group, GroupMember, Expense, Settlement } from '../types';
import {
  formatCurrency,
  getCurrencyDecimals,
  normalizeCurrencyCode,
} from '../utils/currency';
import {
  parseExpensePayers,
  getUserPaidInExpense,
} from '../utils/balanceCalculator';
import { APP_LIMITS } from '../constants/limits';

export type ExportDateRange = 'all' | 'this_month' | 'prev_month' | 'this_year';
export type ExportFormat = 'csv' | 'summary';

export interface ExportDataOptions {
  group: Group;
  members: GroupMember[];
  expenses: Expense[];
  settlements: Settlement[];
  format: ExportFormat;
  dateRange: ExportDateRange;
}

export function filterItemsByDateRange<T extends { createdAt: Date | string }>(
  items: T[],
  range: ExportDateRange
): T[] {
  const now = new Date();
  if (range === 'all') return items;

  return items.filter((item) => {
    const d = new Date(item.createdAt);
    if (isNaN(d.getTime())) return true;

    if (range === 'this_month') {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    if (range === 'prev_month') {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      return d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth();
    }
    if (range === 'this_year') {
      return d.getFullYear() === now.getFullYear();
    }
    return true;
  });
}

function escapeCsvField(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '""';
  const str = String(val).replace(/"/g, '""');
  // Formula Injection Prevention: Prefix dangerous characters with single quote
  const safeStr = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safeStr}"`;
}

function formatExportPayers(
  expense: Expense,
  memberNameMap: Map<string, string>,
  fallbackCurrency: string
): string {
  const payers = parseExpensePayers(expense);
  if (payers.length === 0) return 'Unknown';
  const expCurr = normalizeCurrencyCode(expense.currency || fallbackCurrency);
  if (payers.length === 1) {
    const uid = payers[0].userId;
    return memberNameMap.get(uid) || uid;
  }
  return payers
    .map((p) => `${memberNameMap.get(p.userId) || p.userId} (${formatCurrency(p.amount, expCurr)})`)
    .join(', ');
}

export function generateGroupCsv({
  group,
  members,
  expenses,
  settlements,
  dateRange,
}: {
  group: Group;
  members: GroupMember[];
  expenses: Expense[];
  settlements: Settlement[];
  dateRange: ExportDateRange;
}): string {
  const memberNameMap = new Map(members.map((m) => [m.userId, m.userName]));
  const groupDefaultCurr = normalizeCurrencyCode(group.currency || 'INR');
  const boundedExpenses = filterItemsByDateRange(
    expenses.filter((e) => !e.isDeleted),
    dateRange
  ).slice(0, APP_LIMITS.EXPORT.MAX_EXPORT_ROWS);
  const boundedSettlements = filterItemsByDateRange(
    settlements.filter((s) => !s.isDeleted),
    dateRange
  ).slice(0, APP_LIMITS.EXPORT.MAX_EXPORT_ROWS);

  const lines: string[] = [];

  // 1. Group Header
  lines.push(`"SPLITWISER GROUP FINANCIAL EXPORT"`);
  lines.push(`"Group Name",${escapeCsvField(group.name)}`);
  lines.push(`"Group Type",${escapeCsvField(group.type || 'Standard')}`);
  lines.push(`"Currency",${escapeCsvField(groupDefaultCurr)}`);
  lines.push(`"Date Range",${escapeCsvField(dateRange.toUpperCase())}`);
  lines.push(`"Export Generated",${escapeCsvField(new Date().toLocaleString())}`);
  lines.push(`"Total Members",${members.length}`);
  lines.push('');

  // 2. Members Summary
  lines.push(`"--- GROUP MEMBERS ---"`);
  lines.push(`"Member Name","Role","Joined Date"`);
  members.forEach((m) => {
    const joined = m.joinedAt ? new Date(m.joinedAt).toLocaleDateString() : '';
    lines.push(`${escapeCsvField(m.userName)},${escapeCsvField(m.role)},${escapeCsvField(joined)}`);
  });
  lines.push('');

  // 3. Expenses Table
  lines.push(`"--- EXPENSES (${boundedExpenses.length}) ---"`);
  lines.push(
    `"Date","Description","Category","Paid By","Total Amount","Currency","Split Type","Participants Count"`
  );
  boundedExpenses.forEach((e) => {
    const dateStr = new Date(e.createdAt).toLocaleDateString();
    const expCurr = normalizeCurrencyCode(e.currency || groupDefaultCurr);
    const decimals = getCurrencyDecimals(expCurr);
    const payerName = formatExportPayers(e, memberNameMap, groupDefaultCurr);
    const splitCount = e.splits?.length || 0;
    lines.push(
      [
        escapeCsvField(dateStr),
        escapeCsvField(e.description),
        escapeCsvField(e.tags?.[0] || 'General'),
        escapeCsvField(payerName),
        escapeCsvField((e.amount || 0).toFixed(decimals)),
        escapeCsvField(expCurr),
        escapeCsvField(e.splitType),
        escapeCsvField(splitCount),
      ].join(',')
    );
  });
  lines.push('');

  // 4. Settlements Table
  lines.push(`"--- RECORDED SETTLEMENTS (${boundedSettlements.length}) ---"`);
  lines.push(`"Date","From Member","To Member","Amount","Currency"`);
  boundedSettlements.forEach((s) => {
    const dateStr = new Date(s.createdAt).toLocaleDateString();
    const settCurr = normalizeCurrencyCode(s.currency || groupDefaultCurr);
    const decimals = getCurrencyDecimals(settCurr);
    const fromName = memberNameMap.get(s.fromUserId) || s.fromUserId;
    const toName = memberNameMap.get(s.toUserId) || s.toUserId;
    lines.push(
      [
        escapeCsvField(dateStr),
        escapeCsvField(fromName),
        escapeCsvField(toName),
        escapeCsvField((s.amount || 0).toFixed(decimals)),
        escapeCsvField(settCurr),
      ].join(',')
    );
  });

  return lines.join('\n');
}

export function generateGroupSummary({
  group,
  members,
  expenses,
  settlements,
  dateRange,
}: {
  group: Group;
  members: GroupMember[];
  expenses: Expense[];
  settlements: Settlement[];
  dateRange: ExportDateRange;
}): string {
  const memberNameMap = new Map(members.map((m) => [m.userId, m.userName]));
  const groupDefaultCurr = normalizeCurrencyCode(group.currency || 'INR');
  const filteredExpenses = filterItemsByDateRange(
    expenses.filter((e) => !e.isDeleted),
    dateRange
  );
  const filteredSettlements = filterItemsByDateRange(
    settlements.filter((s) => !s.isDeleted),
    dateRange
  );

  // Isolate totals strictly by currency — never combine amounts across currencies
  const expenseTotalsByCurr = new Map<string, number>();
  filteredExpenses.forEach((e) => {
    const c = normalizeCurrencyCode(e.currency || groupDefaultCurr);
    expenseTotalsByCurr.set(c, (expenseTotalsByCurr.get(c) || 0) + (e.amount || 0));
  });

  const settlementTotalsByCurr = new Map<string, number>();
  filteredSettlements.forEach((s) => {
    const c = normalizeCurrencyCode(s.currency || groupDefaultCurr);
    settlementTotalsByCurr.set(c, (settlementTotalsByCurr.get(c) || 0) + (s.amount || 0));
  });

  const expenseTotalsStr =
    expenseTotalsByCurr.size > 0
      ? Array.from(expenseTotalsByCurr.entries())
          .map(([curr, amt]) => formatCurrency(amt, curr))
          .join(' + ')
      : formatCurrency(0, groupDefaultCurr);

  const settlementTotalsStr =
    settlementTotalsByCurr.size > 0
      ? Array.from(settlementTotalsByCurr.entries())
          .map(([curr, amt]) => formatCurrency(amt, curr))
          .join(' + ')
      : formatCurrency(0, groupDefaultCurr);

  const lines: string[] = [
    `📊 ${group.name.toUpperCase()} — FINANCIAL REPORT`,
    `Date Range: ${dateRange === 'all' ? 'All time' : dateRange.replace('_', ' ')}`,
    `Generated: ${new Date().toLocaleDateString()}`,
    `----------------------------------------`,
    `Total Expenses: ${expenseTotalsStr} (${filteredExpenses.length} transactions)`,
    `Total Settled: ${settlementTotalsStr} (${filteredSettlements.length} payments)`,
    `Members (${members.length}): ${members.map((m) => m.userName).join(', ')}`,
    `----------------------------------------`,
    `Recent Expenses:`,
  ];

  filteredExpenses.slice(0, 10).forEach((e) => {
    const expCurr = normalizeCurrencyCode(e.currency || groupDefaultCurr);
    const payer = formatExportPayers(e, memberNameMap, groupDefaultCurr);
    const date = new Date(e.createdAt).toLocaleDateString();
    lines.push(`• ${date} — ${e.description}: ${formatCurrency(e.amount, expCurr)} (Paid by ${payer})`);
  });

  if (filteredExpenses.length > 10) {
    lines.push(`... and ${filteredExpenses.length - 10} more expenses.`);
  }

  return lines.join('\n');
}

export async function shareGroupExport(
  options: ExportDataOptions,
  customShare?: (content: { title: string; message: string }) => Promise<any>
): Promise<void> {
  const content =
    options.format === 'csv'
      ? generateGroupCsv(options)
      : generateGroupSummary(options);

  const title = `${options.group.name}_financial_export.${options.format === 'csv' ? 'csv' : 'txt'}`;

  if (customShare) {
    await customShare({ title, message: content });
  }
}

/**
 * Generates a full CSV export of all personal and group expenses for a user.
 */
export function generateAllUserDataCsv(
  expenses: (Expense & { groupName?: string; isPersonal?: boolean })[],
  userId: string
): string {
  const activeExpenses = expenses.filter((e) => !e.isDeleted);
  const lines: string[] = [];

  lines.push(`"SPLITWISER COMPLETE FINANCIAL EXPORT"`);
  lines.push(`"Export Generated",${escapeCsvField(new Date().toLocaleString())}`);
  lines.push(`"Total Expenses",${activeExpenses.length}`);
  lines.push('');
  lines.push(
    `"Date","Description","Type","Group / Ledger","Amount","Currency","Paid By Me","My Share","Category"`
  );

  activeExpenses.forEach((e) => {
    const dateStr = new Date(e.createdAt).toLocaleDateString();
    const typeStr = e.isPersonal ? 'Personal' : 'Group';
    const expCurr = normalizeCurrencyCode(e.currency || 'INR');
    const decimals = getCurrencyDecimals(expCurr);
    const myPaidAmount = getUserPaidInExpense(e, userId);
    const isPayer = myPaidAmount > 0;
    const mySplit = e.splits?.find((s) => s.userId === userId);
    const myShareAmount = mySplit
      ? mySplit.amount.toFixed(decimals)
      : isPayer
      ? myPaidAmount.toFixed(decimals)
      : (0).toFixed(decimals);

    lines.push(
      [
        escapeCsvField(dateStr),
        escapeCsvField(e.description),
        escapeCsvField(typeStr),
        escapeCsvField(e.groupName || 'Personal'),
        escapeCsvField((e.amount || 0).toFixed(decimals)),
        escapeCsvField(expCurr),
        escapeCsvField(isPayer ? 'Yes' : 'No'),
        escapeCsvField(myShareAmount),
        escapeCsvField(e.tags?.[0] || 'General'),
      ].join(',')
    );
  });

  return lines.join('\n');
}
