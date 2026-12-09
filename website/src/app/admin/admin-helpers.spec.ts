import {
  actionTypeLabel,
  buildAdminUsersCsv,
  eligibilityBadgeMeta,
  matchesDeletionConfirmation,
  statusBadgeMeta,
} from './admin-helpers';
import type { AdminUserRow } from './admin.models';

describe('Admin helpers', () => {
  it('validates typed deletion confirmations for UID or case-insensitive email', () => {
    expect(matchesDeletionConfirmation('ROHAN@example.com', 'rohan@example.com', 'u_123')).toBeTrue();
    expect(matchesDeletionConfirmation('u_123', 'rohan@example.com', 'u_123')).toBeTrue();
    expect(matchesDeletionConfirmation('wrong', 'rohan@example.com', 'u_123')).toBeFalse();
    expect(matchesDeletionConfirmation('', 'rohan@example.com', 'u_123')).toBeFalse();
  });

  it('escapes formula injection cleanly in CSV export', () => {
    const sample: AdminUserRow = {
      uid: 'u1',
      name: '=HYPERLINK("http://evil")',
      email: 'test@example.com',
      photoUrl: null,
      accountType: 'permanent',
      authProviders: ['google.com'],
      primaryProvider: 'google.com',
      isAdmin: false,
      currency: 'INR',
      onboardingCompleted: true,
      hasCompletedProfile: true,
      registrationDate: '2026-01-01T00:00:00.000Z',
      lastSignInAt: null,
      lastAppActivityAt: null,
      activityDataUnavailable: true,
      activityLabel: 'Activity data unavailable',
      daysSinceCreation: 120,
      daysSinceSignIn: null,
      daysSinceAppActivity: null,
      effectiveInactiveDays: 120,
      neverSignedIn: true,
      neverOpenedApp: true,
      recentlyCreatedNotYetActive: false,
      accountStatus: 'activity_unavailable',
      isDisabled: false,
      pendingDeletion: false,
      isDeletionCandidate: true,
      groupsCount: 0,
      groupsOwnedCount: 0,
      personalExpenseCount: 0,
      sharedExpenseCount: 0,
      expenseCount: 0,
      settlementCount: 0,
      hasOutstandingBalance: false,
    };

    const csv = buildAdminUsersCsv([sample]);
    expect(csv).toContain('"\'=HYPERLINK(""http://evil"")"');
    expect(csv).toContain('Activity data unavailable');
  });

  it('provides consistent labels for status, eligibility, and audit actions', () => {
    expect(statusBadgeMeta('long_term_inactive').label).toContain('180d+');
    expect(eligibilityBadgeMeta('requires_ownership_transfer').label).toContain('Ownership Transfer');
    expect(actionTypeLabel('ownership_transferred')).toBe('Ownership Transferred');
  });
});
