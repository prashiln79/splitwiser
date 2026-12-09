import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminApiService } from '../admin-api.service';
import {
  eligibilityBadgeMeta,
  formatDateTime,
  matchesDeletionConfirmation,
  statusBadgeMeta,
} from '../admin-helpers';
import type { AdminUserDetail, DeletionEligibilityResult } from '../admin.models';

@Component({
  selector: 'app-admin-user-detail',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          (click)="back.emit()"
          class="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-bold text-[var(--text-strong)] hover:border-[var(--accent)]"
        >
          &larr; Back to User List
        </button>

        @if (detail()) {
          <button
            type="button"
            (click)="loadDetail()"
            [disabled]="loading()"
            class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-xs font-bold text-[var(--text-strong)]"
          >
            {{ loading() ? 'Refreshing...' : 'Re-run Stage 1 Assessment' }}
          </button>
        }
      </div>

      @if (loading() && !detail()) {
        <div class="space-y-4">
          <div class="h-36 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)]"></div>
          <div class="h-52 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)]"></div>
        </div>
      } @else if (error() && !detail()) {
        <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-5 text-sm text-rose-800 dark:text-rose-200">
          {{ error() }}
        </div>
      } @else if (detail(); as d) {
        <!-- Section A: Account Information -->
        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div class="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div class="flex items-center gap-4">
              @if (d.account.photoUrl) {
                <img
                  [src]="d.account.photoUrl"
                  [alt]="d.account.name"
                  class="h-14 w-14 rounded-2xl border border-[var(--border)] object-cover"
                />
              } @else {
                <div class="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-xl font-black text-[var(--accent)]">
                  {{ (d.account.name || 'U').slice(0, 1).toUpperCase() }}
                </div>
              }
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h2 class="text-xl font-black text-[var(--text-strong)]">{{ d.account.name }}</h2>
                  @let sMeta = statusMeta(d.account.accountStatus);
                  <span [class]="'rounded-full border px-2.5 py-0.5 text-xs font-bold ' + sMeta.toneClass">
                    {{ sMeta.label }}
                  </span>
                  @if (d.account.isAdmin) {
                    <span class="rounded-full bg-purple-500/15 px-2.5 py-0.5 text-xs font-bold text-purple-700 dark:text-purple-300">
                      ADMIN CLAIM
                    </span>
                  }
                </div>
                <p class="mt-1 text-sm text-[var(--text-muted)]">{{ d.account.email || 'No email linked' }}</p>
                <p class="mt-0.5 font-mono text-xs text-[var(--text-muted)]">UID: {{ d.account.uid }}</p>
              </div>
            </div>

            <div class="text-xs text-[var(--text-muted)] sm:text-right">
              <p>Type: <strong class="capitalize text-[var(--text-strong)]">{{ d.account.accountType }}</strong> &bull; Providers: <strong>{{ d.account.authProviders.join(', ') }}</strong></p>
              <p class="mt-1">Created: <strong class="text-[var(--text-strong)]">{{ fmtDt(d.account.registrationDate) }}</strong></p>
              <p class="mt-0.5">Last Auth Sign-In: <strong class="text-[var(--text-strong)]">{{ d.usage.lastSignInAt ? fmtDt(d.usage.lastSignInAt) : 'Never signed in' }}</strong></p>
              <p class="mt-0.5">Last App Activity: <strong class="text-[var(--text-strong)]">{{ d.usage.lastAppActivityAt ? fmtDt(d.usage.lastAppActivityAt) : (d.usage.activityLabel || 'Activity data unavailable') }}</strong></p>
            </div>
          </div>
        </div>

        <!-- Section B: Usage Metrics & Financial Reference Summary -->
        <div class="grid gap-5 lg:grid-cols-2">
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Application Usage</h3>
            <div class="mt-4 grid grid-cols-3 gap-3">
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Groups Owned / Joined</p>
                <p class="mt-1 text-lg font-black text-[var(--text-strong)]">{{ d.usage.groupsCreated }} / {{ d.usage.groupsJoined }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Personal / Shared Bills</p>
                <p class="mt-1 text-lg font-black text-[var(--text-strong)]">{{ d.usage.personalExpensesCount }} / {{ d.usage.sharedExpensesCount }}</p>
              </div>
              <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <p class="text-xs text-[var(--text-muted)]">Settlements / Friends</p>
                <p class="mt-1 text-lg font-black text-[var(--text-strong)]">{{ d.usage.settlementsCount }} / {{ d.usage.directFriendshipsCount }}</p>
              </div>
            </div>
          </div>

          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Financial References (Read-Only)</h3>
            <p class="mt-1 text-xs text-[var(--text-muted)]">{{ d.financialReferences.note }}</p>
            @if (d.financialReferences.outstandingBalances.length === 0) {
              <div class="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                No unsettled group balances detected. Shared references: {{ d.financialReferences.historicalSharedReferencesCount }}.
              </div>
            } @else {
              <div class="mt-3 space-y-1.5">
                @for (b of d.financialReferences.outstandingBalances; track b.groupId + b.currency) {
                  <div class="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
                    <span class="font-bold text-[var(--text-strong)]">{{ b.groupName }}</span>
                    <span class="font-mono font-bold text-amber-800 dark:text-amber-200">
                      {{ b.balance > 0 ? '+' : '' }}{{ b.balance }} {{ b.currency }}
                    </span>
                  </div>
                }
              </div>
            }
          </div>
        </div>

        <!-- Section C: Group Relationships & Ownership Transfer -->
        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 class="text-sm font-extrabold text-[var(--text-strong)]">Group Relationships ({{ d.groupRelationships.length }})</h3>
          @if (d.groupRelationships.length === 0) {
            <p class="mt-3 text-xs text-[var(--text-muted)]">User is not a member of any active groups.</p>
          } @else {
            <div class="mt-4 space-y-3">
              @for (g of d.groupRelationships; track g.groupId) {
                <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span class="text-sm font-extrabold text-[var(--text-strong)]">{{ g.groupName }}</span>
                      <span class="ml-2 rounded bg-[var(--surface)] px-2 py-0.5 font-semibold text-[var(--text-muted)]">
                        {{ g.isPersonal ? 'Personal' : g.groupType }} &bull; {{ g.currency }}
                      </span>
                      @if (g.isSoleOwner) {
                        <span class="ml-1.5 rounded bg-rose-500/15 px-2 py-0.5 font-bold text-rose-700 dark:text-rose-300">
                          Sole Admin (Transfer Required)
                        </span>
                      } @else if (g.isOwner) {
                        <span class="ml-1.5 rounded bg-sky-500/15 px-2 py-0.5 font-bold text-sky-700 dark:text-sky-300">Owner/Admin</span>
                      }
                    </div>
                    <span class="font-semibold text-[var(--text-muted)]">
                      On deletion:
                      <strong class="text-[var(--text-strong)]">
                        {{ g.cleanupActionOnDelete === 'delete_group' ? 'Delete personal/solo group' : 'Anonymize user as "Deleted user" (preserve bills)' }}
                      </strong>
                    </span>
                  </div>

                  <p class="mt-2 text-[var(--text-muted)]">
                    Members ({{ g.membersCount }}):
                    @for (m of g.members; track m.userId; let last = $last) {
                      <span>{{ m.userName }} ({{ m.role }}){{ last ? '' : ', ' }}</span>
                    }
                  </p>
                  <p class="mt-1 text-[var(--text-muted)]">
                    References: {{ g.expensesReferencingUser }} expense(s), {{ g.settlementsReferencingUser }} settlement(s)
                  </p>

                  @if (g.isSoleOwner) {
                    @let soleInfo = getSoleOwnerInfo(d.eligibility, g.groupId);
                    @if (soleInfo && soleInfo.transferCandidates.length > 0) {
                      <div class="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                        <span class="font-bold text-[var(--text-strong)]">Transfer Ownership To:</span>
                        <select
                          aria-label="Select new group owner"
                          [ngModel]="transferTargets()[g.groupId] || soleInfo.transferCandidates[0].userId"
                          (ngModelChange)="setTransferTarget(g.groupId, $event)"
                          class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-strong)]"
                        >
                          @for (cand of soleInfo.transferCandidates; track cand.userId) {
                            <option [value]="cand.userId">{{ cand.userName }} ({{ cand.role }})</option>
                          }
                        </select>
                        <button
                          type="button"
                          (click)="executeTransferOwnership(g.groupId, soleInfo.transferCandidates[0].userId)"
                          [disabled]="actionBusy()"
                          class="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-contrast)] disabled:opacity-50"
                        >
                          Transfer Admin Ownership
                        </button>
                      </div>
                    }
                  }
                </div>
              }
            </div>
          }
        </div>

        <!-- Section D: Stage 1 Deletion Eligibility + Stage 2 Administrative Operations -->
        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Stage 1 Assessment</span>
              <h3 class="mt-1 text-base font-extrabold text-[var(--text-strong)]">Deletion Eligibility &amp; Dependency Check</h3>
            </div>
            @let eMeta = eligMeta(d.eligibility.eligibilityState);
            <span [class]="'rounded-full border px-3 py-1 text-xs font-bold ' + eMeta.toneClass">
              {{ eMeta.label }}
            </span>
          </div>

          <div class="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5 text-xs">
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[var(--text-muted)]">Owned / Sole Admin</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">
                {{ d.eligibility.checks.ownsGroupsCount }} / {{ d.eligibility.checks.soleOwnerGroupsCount }}
              </p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[var(--text-muted)]">Other Active Members</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">{{ d.eligibility.checks.otherActiveMembersCount }}</p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[var(--text-muted)]">Outstanding Balances</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">{{ d.eligibility.checks.outstandingBalancesCount }}</p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[var(--text-muted)]">Shared Financial Refs</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">{{ d.eligibility.checks.historicalSharedReferencesCount }}</p>
            </div>
            <div class="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
              <p class="text-[var(--text-muted)]">Admin Account Protected</p>
              <p class="mt-1 font-extrabold text-[var(--text-strong)]">{{ d.eligibility.checks.isTargetAdmin || d.eligibility.isSelf ? 'YES (Blocked)' : 'No' }}</p>
            </div>
          </div>

          @if (d.eligibility.blockingReasons.length > 0) {
            <ul class="mt-4 space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              @for (reason of d.eligibility.blockingReasons; track reason) {
                <li>&bull; {{ reason }}</li>
              }
            </ul>
          }

          @if (actionError()) {
            <div class="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
              {{ actionError() }}
            </div>
          }
          @if (actionSuccess()) {
            <div class="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              {{ actionSuccess() }}
            </div>
          }

          <!-- Stage 2 Separated Administrative Operations -->
          @if (!d.eligibility.isSelf && !d.eligibility.isTargetAdmin) {
            <div class="mt-6 space-y-4 border-t border-[var(--border)] pt-5">
              <h4 class="text-sm font-extrabold text-[var(--text-strong)]">Stage 2 — Administrative Lifecycle Actions</h4>

              <div>
                <label for="admin-action-reason" class="block text-xs font-bold text-[var(--text-strong)]">
                  Required Administrator Audit Reason
                </label>
                <input
                  id="admin-action-reason"
                  type="text"
                  [ngModel]="adminReason()"
                  (ngModelChange)="adminReason.set($event)"
                  placeholder="e.g., Inactive guest account >180d approved for cleanup"
                  class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-sm text-[var(--text-strong)]"
                />
              </div>

              <!-- Quick Non-Destructive Operations (Disable / Enable / Mark for Deletion) -->
              <div class="flex flex-wrap gap-2.5">
                @if (d.account.isDisabled) {
                  <button
                    type="button"
                    (click)="runEnable()"
                    [disabled]="actionBusy()"
                    class="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-200"
                  >
                    A. Re-enable Auth Account
                  </button>
                } @else {
                  <button
                    type="button"
                    (click)="runDisable()"
                    [disabled]="actionBusy()"
                    class="rounded-xl border border-slate-500/40 bg-slate-500/10 px-4 py-2 text-xs font-bold text-[var(--text-strong)]"
                  >
                    A. Disable Auth Account (Preserve Data)
                  </button>
                }

                @if (d.account.pendingDeletion) {
                  <button
                    type="button"
                    (click)="runCancelDeletion()"
                    [disabled]="actionBusy()"
                    class="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-800 dark:text-amber-200"
                  >
                    Cancel Pending Deletion
                  </button>
                } @else {
                  <button
                    type="button"
                    (click)="runMarkForDeletion()"
                    [disabled]="actionBusy()"
                    class="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-800 dark:text-amber-200"
                  >
                    B. Mark for Deletion (14d Grace Period)
                  </button>
                }

                <button
                  type="button"
                  (click)="openDeleteReview.set(!openDeleteReview())"
                  [disabled]="d.eligibility.requiresOwnershipTransfer"
                  class="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-700 disabled:opacity-40 dark:text-rose-300"
                >
                  C / D. Open Permanent Deletion Review
                </button>
              </div>

              @if (openDeleteReview()) {
                <div class="rounded-2xl border-2 border-rose-500/40 bg-rose-500/5 p-5 space-y-4">
                  <div class="flex items-start justify-between gap-2">
                    <div>
                      <p class="text-xs font-bold tracking-wider text-rose-700 uppercase dark:text-rose-300">
                        Explicit Confirmation Required
                      </p>
                      <h5 class="mt-1 text-base font-black text-[var(--text-strong)]">
                        Stage 2 Permanent Account Removal
                      </h5>
                    </div>
                    <button
                      type="button"
                      (click)="openDeleteReview.set(false)"
                      class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-bold"
                    >
                      Cancel
                    </button>
                  </div>

                  <p class="text-xs leading-relaxed text-[var(--text)]">
                    Target: <strong>{{ d.account.email || d.account.uid }}</strong> &bull;
                    Personal/solo groups to delete: <strong>{{ d.eligibility.personalGroupsToDelete.length }}</strong> &bull;
                    Shared groups anonymized to <code>"Deleted user"</code> (expenses &amp; settlements preserved intact): <strong>{{ d.eligibility.sharedGroupsToAnonymize.length }}</strong>.
                  </p>

                  <div>
                    <label for="delete-operation-mode" class="block text-xs font-bold text-[var(--text-strong)]">Deletion Mode</label>
                    <select
                      id="delete-operation-mode"
                      [ngModel]="deleteOperation()"
                      (ngModelChange)="deleteOperation.set($event)"
                      class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-strong)]"
                    >
                      <option value="anonymize_and_delete_auth">
                        D + C: Delete Auth + Wipe PII + Preserve Shared History as "Deleted user" (Recommended)
                      </option>
                      <option value="delete_personal_and_auth">
                        Delete Personal Groups/Data + Delete Auth (Shared groups stay intact as "Deleted user")
                      </option>
                      <option value="delete_auth_only">
                        C Only: Delete Firebase Auth Account Only (Keep Firestore documents unchanged)
                      </option>
                    </select>
                  </div>

                  @if (d.eligibility.hasOutstandingBalance) {
                    <label class="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                      <input
                        type="checkbox"
                        [ngModel]="manualOverrideConfirmed()"
                        (ngModelChange)="manualOverrideConfirmed.set($event)"
                        class="mt-0.5"
                      />
                      <span>
                        <strong>Manual Financial Override:</strong> I verified the unsettled balances above and confirm preserving historical amounts while removing this account.
                      </span>
                    </label>
                  }

                  <div>
                    <label for="typed-confirm-target" class="block text-xs font-bold text-[var(--text-strong)]">
                      Type <code class="font-mono">{{ d.account.email || d.account.uid }}</code> to confirm
                    </label>
                    <input
                      id="typed-confirm-target"
                      type="text"
                      [ngModel]="typedConfirmation()"
                      (ngModelChange)="typedConfirmation.set($event)"
                      [placeholder]="d.account.email || d.account.uid"
                      class="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs text-[var(--text-strong)]"
                    />
                  </div>

                  <div class="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      (click)="executeFinalDeletion()"
                      [disabled]="actionBusy() || !canSubmitFinalDeletion()"
                      class="rounded-xl bg-rose-600 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-40"
                    >
                      {{ actionBusy() ? 'Executing Safe Deletion...' : 'Confirm & Execute Deletion' }}
                    </button>
                    <button
                      type="button"
                      (click)="openDeleteReview.set(false)"
                      class="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-bold text-[var(--text-strong)]"
                    >
                      Cancel Safely
                    </button>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class AdminUserDetailComponent {
  private readonly api = inject(AdminApiService);

  readonly uid = input.required<string>();
  readonly back = output<void>();
  readonly deleted = output<string>();

  readonly detail = signal<AdminUserDetail | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly transferTargets = signal<Record<string, string>>({});
  readonly adminReason = signal('');
  readonly openDeleteReview = signal(false);
  readonly deleteOperation = signal<
    'anonymize_and_delete_auth' | 'delete_personal_and_auth' | 'delete_auth_only'
  >('anonymize_and_delete_auth');
  readonly typedConfirmation = signal('');
  readonly manualOverrideConfirmed = signal(false);

  readonly actionBusy = signal(false);
  readonly actionError = signal<string | null>(null);
  readonly actionSuccess = signal<string | null>(null);

  constructor() {
    effect(() => {
      const targetUid = this.uid();
      if (targetUid) {
        this.openDeleteReview.set(false);
        this.typedConfirmation.set('');
        this.manualOverrideConfirmed.set(false);
        this.actionError.set(null);
        this.actionSuccess.set(null);
        void this.loadDetail();
      }
    });
  }

  async loadDetail(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = await this.api.getUserDetail(this.uid());
      this.detail.set(data);
    } catch (err: any) {
      this.error.set(err?.message || 'Failed to load user details.');
    } finally {
      this.loading.set(false);
    }
  }

  getSoleOwnerInfo(eligibility: DeletionEligibilityResult, groupId: string) {
    return eligibility.soleOwnerGroups.find((s) => s.groupId === groupId) || null;
  }

  setTransferTarget(groupId: string, newOwnerUid: string): void {
    this.transferTargets.update((curr) => ({ ...curr, [groupId]: newOwnerUid }));
  }

  async executeTransferOwnership(groupId: string, fallbackOwnerUid: string): Promise<void> {
    const targetOwner = this.transferTargets()[groupId] || fallbackOwnerUid;
    const reason = this.adminReason().trim() || 'Pre-deletion admin group ownership transfer';
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);
    try {
      await this.api.transferOwnership(this.uid(), {
        groupId,
        newOwnerUid: targetOwner,
        reason,
      });
      this.actionSuccess.set(`Transferred ownership of group ${groupId} to ${targetOwner}.`);
      await this.loadDetail();
    } catch (err: any) {
      this.actionError.set(err?.message || 'Ownership transfer failed.');
    } finally {
      this.actionBusy.set(false);
    }
  }

  async runDisable(): Promise<void> {
    const reason = this.adminReason().trim();
    if (!reason) {
      this.actionError.set('Enter an administrative reason before disabling this account.');
      return;
    }
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);
    try {
      await this.api.disableUser(this.uid(), reason);
      this.actionSuccess.set('Firebase Authentication account disabled and refresh tokens revoked.');
      await this.loadDetail();
    } catch (err: any) {
      this.actionError.set(err?.message || 'Disable account failed.');
    } finally {
      this.actionBusy.set(false);
    }
  }

  async runEnable(): Promise<void> {
    const reason = this.adminReason().trim() || 'Re-enabled account after admin review';
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);
    try {
      await this.api.enableUser(this.uid(), reason);
      this.actionSuccess.set('Firebase Authentication account re-enabled.');
      await this.loadDetail();
    } catch (err: any) {
      this.actionError.set(err?.message || 'Enable account failed.');
    } finally {
      this.actionBusy.set(false);
    }
  }

  async runMarkForDeletion(): Promise<void> {
    const reason = this.adminReason().trim();
    if (!reason) {
      this.actionError.set('Enter an administrative reason before marking this account for deletion.');
      return;
    }
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);
    try {
      await this.api.markForDeletion(this.uid(), reason, 14);
      this.actionSuccess.set('Marked account for deletion with a 14-day grace period.');
      await this.loadDetail();
    } catch (err: any) {
      this.actionError.set(err?.message || 'Failed to mark for deletion.');
    } finally {
      this.actionBusy.set(false);
    }
  }

  async runCancelDeletion(): Promise<void> {
    const reason = this.adminReason().trim() || 'Pending deletion cancelled by administrator';
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);
    try {
      await this.api.cancelDeletion(this.uid(), reason);
      this.actionSuccess.set('Pending deletion request cancelled.');
      await this.loadDetail();
    } catch (err: any) {
      this.actionError.set(err?.message || 'Failed to cancel deletion.');
    } finally {
      this.actionBusy.set(false);
    }
  }

  canSubmitFinalDeletion(): boolean {
    const d = this.detail();
    if (!d) return false;
    if (!this.adminReason().trim()) return false;
    if (!matchesDeletionConfirmation(this.typedConfirmation(), d.account.email, d.account.uid)) {
      return false;
    }
    if (d.eligibility.requiresOwnershipTransfer) return false;
    if (d.eligibility.hasOutstandingBalance && !this.manualOverrideConfirmed()) return false;
    return true;
  }

  async executeFinalDeletion(): Promise<void> {
    const d = this.detail();
    if (!d || !this.canSubmitFinalDeletion()) return;
    this.actionBusy.set(true);
    this.actionError.set(null);
    this.actionSuccess.set(null);

    const idempotencyKey = `del_${d.account.uid}_${Date.now()}`;
    try {
      const res = await this.api.executeDeletion(d.account.uid, {
        operation: this.deleteOperation(),
        reason: this.adminReason().trim(),
        confirmInput: this.typedConfirmation().trim(),
        manualFinancialOverride: this.manualOverrideConfirmed(),
        idempotencyKey,
      });
      if (res.status === 'completed') {
        this.openDeleteReview.set(false);
        this.actionSuccess.set(
          `Confirmed by backend: ${this.deleteOperation()} completed safely. Shared financial records preserved.`
        );
        this.deleted.emit(d.account.uid);
      }
    } catch (err: any) {
      this.actionError.set(
        (err?.message || 'Account deletion failed.') +
          ' Partial steps are tracked under Deletion Review for safe idempotent retry.'
      );
    } finally {
      this.actionBusy.set(false);
    }
  }

  fmtDt = formatDateTime;
  statusMeta = statusBadgeMeta;
  eligMeta = eligibilityBadgeMeta;
}
