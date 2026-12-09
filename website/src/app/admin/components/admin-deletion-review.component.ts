import { ChangeDetectionStrategy, Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AdminApiService } from '../admin-api.service';
import { formatDateTime } from '../admin-helpers';
import type { DeletionRequestRecord } from '../admin.models';

@Component({
  selector: 'app-admin-deletion-review',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div class="flex flex-wrap gap-2">
          @for (tab of statusTabs; track tab.id) {
            <button
              type="button"
              (click)="selectStatus(tab.id)"
              [class]="statusFilter() === tab.id
                ? 'rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-contrast)]'
                : 'rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)]'"
            >
              {{ tab.label }}
            </button>
          }
        </div>
        <button
          type="button"
          (click)="loadRequests()"
          [disabled]="loading()"
          class="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-bold text-[var(--text-strong)]"
        >
          Refresh Queue
        </button>
      </div>

      @if (error()) {
        <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 text-sm text-rose-800 dark:text-rose-200">
          {{ error() }}
        </div>
      }

      @if (loading()) {
        <div class="h-44 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)]"></div>
      } @else if (requests().length === 0) {
        <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
          <p class="text-sm font-bold text-[var(--text-strong)]">No deletion requests match "{{ statusFilter() }}"</p>
          <p class="mt-1 text-xs text-[var(--text-muted)]">
            Mark inactive users from their individual profile to queue them here for Stage 2 grace-period approval.
          </p>
        </div>
      } @else {
        <div class="space-y-3">
          @for (req of requests(); track req.requestId) {
            <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm font-extrabold text-[var(--text-strong)]">
                      {{ req.targetName || req.targetEmail || req.targetUid }}
                    </span>
                    <span
                      [class]="req.status === 'failed'
                        ? 'rounded-full bg-rose-500/15 px-2.5 py-0.5 font-bold text-rose-700 dark:text-rose-300'
                        : req.status === 'completed'
                        ? 'rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-bold text-emerald-700 dark:text-emerald-300'
                        : 'rounded-full bg-amber-500/15 px-2.5 py-0.5 font-bold text-amber-800 dark:text-amber-200'"
                    >
                      {{ req.status }}
                    </span>
                  </div>
                  <p class="mt-1 font-mono text-[11px] text-[var(--text-muted)]">UID: {{ req.targetUid }} &bull; Email: {{ req.targetEmail || '—' }}</p>
                  <p class="mt-1.5 text-[var(--text)]">Reason: {{ req.reason || '—' }}</p>
                  @if (req.gracePeriodEndsAt) {
                    <p class="mt-1 text-[var(--text-muted)]">Grace Period Ends: {{ fmtDt(req.gracePeriodEndsAt) }}</p>
                  }
                  @if (req.lastError) {
                    <p class="mt-1.5 rounded bg-rose-500/10 px-2.5 py-1.5 font-semibold text-rose-700 dark:text-rose-300">
                      Failure: {{ req.lastError }} (Retries: {{ req.retryCount || 0 }})
                    </p>
                  }
                </div>

                <div class="flex flex-wrap gap-2">
                  @if (req.status !== 'completed') {
                    <button
                      type="button"
                      (click)="inspectUser.emit(req.targetUid)"
                      class="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-contrast)]"
                    >
                      {{ req.status === 'failed' ? 'Inspect & Retry' : 'Review Stage 2' }}
                    </button>
                  }
                </div>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class AdminDeletionReviewComponent implements OnInit {
  private readonly api = inject(AdminApiService);
  readonly inspectUser = output<string>();

  readonly statusFilter = signal('all');
  readonly requests = signal<DeletionRequestRecord[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  readonly statusTabs = [
    { id: 'all', label: 'All Requests' },
    { id: 'pending_deletion', label: 'Pending Grace Period' },
    { id: 'failed', label: 'Partial / Failed (Retry)' },
    { id: 'completed', label: 'Completed' },
    { id: 'cancelled', label: 'Cancelled' },
  ];

  ngOnInit(): void {
    void this.loadRequests();
  }

  selectStatus(status: string): void {
    this.statusFilter.set(status);
    void this.loadRequests();
  }

  async loadRequests(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await this.api.listDeletionRequests(this.statusFilter());
      this.requests.set(res.items);
    } catch (err: any) {
      this.error.set(err?.message || 'Failed to load deletion review queue.');
    } finally {
      this.loading.set(false);
    }
  }

  fmtDt = formatDateTime;
}
