import type {
  AccountActivityStatus,
  AdminUserRow,
  EligibilityState,
} from './admin.models';

export interface BadgeMeta {
  label: string;
  toneClass: string;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDaysAgo(days: number | null | undefined, unavailableLabel = 'Unavailable'): string {
  if (days === null || days === undefined) return unavailableLabel;
  if (days === 0) return 'Today';
  if (days === 1) return '1d ago';
  return `${days}d ago`;
}

export function statusBadgeMeta(status: AccountActivityStatus): BadgeMeta {
  switch (status) {
    case 'active':
      return {
        label: 'Active',
        toneClass: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300',
      };
    case 'recently_inactive':
      return {
        label: 'Recently Inactive (30–89d)',
        toneClass: 'bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300',
      };
    case 'inactive':
      return {
        label: 'Inactive (90–179d)',
        toneClass: 'bg-orange-500/15 text-orange-700 border-orange-500/30 dark:text-orange-300',
      };
    case 'long_term_inactive':
      return {
        label: 'Long-Term Inactive (180d+)',
        toneClass: 'bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300',
      };
    case 'recently_created':
      return {
        label: 'Newly Registered',
        toneClass: 'bg-sky-500/15 text-sky-700 border-sky-500/30 dark:text-sky-300',
      };
    case 'pending_deletion':
      return {
        label: 'Marked for Deletion',
        toneClass: 'bg-red-600/15 text-red-700 border-red-600/35 dark:text-red-300',
      };
    case 'disabled':
      return {
        label: 'Disabled',
        toneClass: 'bg-slate-500/15 text-slate-700 border-slate-500/30 dark:text-slate-300',
      };
    default:
      return {
        label: 'Activity Unavailable',
        toneClass: 'bg-slate-500/10 text-[var(--text-muted)] border-[var(--border)]',
      };
  }
}

export function eligibilityBadgeMeta(state: EligibilityState): BadgeMeta {
  switch (state) {
    case 'eligible':
      return {
        label: 'Eligible for Deletion',
        toneClass: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300',
      };
    case 'requires_ownership_transfer':
      return {
        label: 'Requires Ownership Transfer',
        toneClass: 'bg-red-500/15 text-red-700 border-red-500/35 dark:text-red-300',
      };
    case 'has_outstanding_balance':
      return {
        label: 'Has Outstanding Balance',
        toneClass: 'bg-amber-500/15 text-amber-700 border-amber-500/35 dark:text-amber-300',
      };
    case 'requires_financial_review':
      return {
        label: 'Requires Financial Review',
        toneClass: 'bg-orange-500/15 text-orange-700 border-orange-500/35 dark:text-orange-300',
      };
    case 'admin_blocked':
      return {
        label: 'Administrator – Blocked',
        toneClass: 'bg-purple-500/15 text-purple-700 border-purple-500/35 dark:text-purple-300',
      };
    default:
      return {
        label: 'Requires Manual Approval',
        toneClass: 'bg-slate-500/15 text-slate-700 border-slate-500/30 dark:text-slate-300',
      };
  }
}

export function actionTypeLabel(actionType: string): string {
  const map: Record<string, string> = {
    admin_login: 'Admin Login',
    account_reviewed: 'Eligibility Review',
    account_disabled: 'Account Disabled',
    account_enabled: 'Account Enabled',
    marked_for_deletion: 'Marked for Deletion',
    deletion_cancelled: 'Deletion Cancelled',
    ownership_transferred: 'Ownership Transferred',
    deletion_approved: 'Deletion Started',
    personal_data_anonymized: 'Personal Data Anonymized',
    account_deleted: 'Account Deleted',
    deletion_failed: 'Deletion Failed',
    dashboard_rebuilt: 'Metrics Rebuilt',
  };
  return map[actionType] || actionType;
}

export function matchesDeletionConfirmation(
  typedInput: string,
  targetEmail: string | null | undefined,
  targetUid: string
): boolean {
  const clean = typedInput.trim();
  if (!clean) return false;
  if (clean === targetUid) return true;
  if (targetEmail && clean.toLowerCase() === targetEmail.trim().toLowerCase()) {
    return true;
  }
  return false;
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildAdminUsersCsv(rows: readonly AdminUserRow[]): string {
  const headers = [
    'UID',
    'Name',
    'Email',
    'Account Type',
    'Providers',
    'Status',
    'Registration Date',
    'Last Sign-In',
    'Last App Activity',
    'Effective Inactive Days',
    'Groups Count',
    'Groups Owned',
    'Personal Expenses',
    'Shared Expenses',
    'Settlements',
    'Outstanding Balance',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.uid,
        r.name,
        r.email || '',
        r.accountType,
        r.authProviders.join('; '),
        r.accountStatus,
        r.registrationDate || '',
        r.lastSignInAt || 'Never signed in',
        r.lastAppActivityAt || r.activityLabel || 'Activity data unavailable',
        r.effectiveInactiveDays ?? '',
        r.groupsCount,
        r.groupsOwnedCount,
        r.personalExpenseCount,
        r.sharedExpenseCount,
        r.settlementCount,
        r.hasOutstandingBalance ? 'Yes' : 'No',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
