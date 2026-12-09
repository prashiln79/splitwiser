import { Injectable, inject } from '@angular/core';
import { AdminAuthService } from './admin-auth.service';
import type {
  AdminDashboardStats,
  AdminUserDetail,
  AuditLogEntry,
  DeletionEligibilityResult,
  DeletionRequestRecord,
  InactiveUsersResponse,
  PaginatedUsersResponse,
} from './admin.models';

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly authService = inject(AdminAuthService);

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options?: {
      query?: Record<string, string | number | boolean | null | undefined>;
      body?: unknown;
    },
    retriedWithFreshToken = false
  ): Promise<T> {
    const token = await this.authService.getFreshIdToken(retriedWithFreshToken);
    const base = this.authService.apiBaseUrl();
    const url = new URL(`${base}${path}`);

    if (options?.query) {
      for (const [k, v] of Object.entries(options.query)) {
        if (v !== undefined && v !== null && String(v) !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const res = await fetch(url.toString(), {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(options?.body ?? {}) } : {}),
    });

    if (res.status === 401 && !retriedWithFreshToken) {
      return this.request<T>(method, path, options, true);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = data?.error?.code || `http/${res.status}`;
      const message = data?.error?.message || `Request failed with HTTP ${res.status}`;
      await this.authService.handleBackendAuthFailure(res.status, code, message);
      throw new AdminApiError(res.status, code, message);
    }

    return data as T;
  }

  getDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    rebuild?: boolean;
  } = {}): Promise<AdminDashboardStats> {
    const th = this.authService.thresholds();
    return this.request<AdminDashboardStats>('GET', '/dashboard', {
      query: {
        range: params.range || '30d',
        start: params.start,
        end: params.end,
        rebuild: params.rebuild ? 'true' : undefined,
        activeMaxDays: th.activeMaxDays,
        recentInactiveMaxDays: th.recentInactiveMaxDays,
        inactiveMaxDays: th.inactiveMaxDays,
        deletionCandidateDays: th.deletionCandidateDays,
      },
    });
  }

  rebuildDashboard(params: { range?: string; start?: string | null; end?: string | null; reason?: string } = {}): Promise<AdminDashboardStats> {
    const th = this.authService.thresholds();
    return this.request<AdminDashboardStats>('POST', '/dashboard/rebuild', {
      body: {
        range: params.range || '30d',
        start: params.start,
        end: params.end,
        reason: params.reason || 'Administrator triggered dashboard metrics rebuild',
        thresholds: th,
      },
    });
  }

  listUsers(params: {
    limit?: number;
    pageToken?: string | null;
    search?: string;
    status?: string;
    accountType?: string;
    registeredFrom?: string | null;
    registeredTo?: string | null;
    sortBy?: 'createdAt' | 'lastActiveAt';
    sortDir?: 'asc' | 'desc';
  } = {}): Promise<PaginatedUsersResponse> {
    const th = this.authService.thresholds();
    return this.request<PaginatedUsersResponse>('GET', '/users', {
      query: {
        ...params,
        activeMaxDays: th.activeMaxDays,
        recentInactiveMaxDays: th.recentInactiveMaxDays,
        inactiveMaxDays: th.inactiveMaxDays,
        deletionCandidateDays: th.deletionCandidateDays,
      },
    });
  }

  listInactiveUsers(params: {
    thresholdDays?: number;
    filter?: string;
    limit?: number;
    pageToken?: string | null;
  } = {}): Promise<InactiveUsersResponse> {
    return this.request<InactiveUsersResponse>('GET', '/inactive', {
      query: params,
    });
  }

  getUserDetail(uid: string): Promise<AdminUserDetail> {
    return this.request<AdminUserDetail>('GET', `/users/${encodeURIComponent(uid)}`);
  }

  assessEligibility(uid: string, reason?: string): Promise<DeletionEligibilityResult> {
    return this.request<DeletionEligibilityResult>(
      'POST',
      `/users/${encodeURIComponent(uid)}/eligibility`,
      { body: { reason } }
    );
  }

  transferOwnership(
    uid: string,
    payload: { groupId: string; newOwnerUid: string; reason: string }
  ): Promise<{ groupId: string; previousOwnerUid: string; newOwnerUid: string }> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/transfer-ownership`, {
      body: payload,
    });
  }

  disableUser(uid: string, reason: string): Promise<{ uid: string; disabled: boolean }> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/disable`, {
      body: { reason },
    });
  }

  enableUser(uid: string, reason: string): Promise<{ uid: string; disabled: boolean }> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/enable`, {
      body: { reason },
    });
  }

  markForDeletion(
    uid: string,
    reason: string,
    gracePeriodDays = 14
  ): Promise<DeletionRequestRecord> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/mark-deletion`, {
      body: { reason, gracePeriodDays },
    });
  }

  cancelDeletion(uid: string, reason: string): Promise<{ targetUid: string; status: string }> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/cancel-deletion`, {
      body: { reason },
    });
  }

  executeDeletion(
    uid: string,
    payload: {
      operation: 'delete_auth_only' | 'anonymize_and_delete_auth' | 'delete_personal_and_auth';
      reason: string;
      confirmInput: string;
      manualFinancialOverride: boolean;
      idempotencyKey: string;
    }
  ): Promise<{
    status: string;
    idempotentReplay?: boolean;
    targetUid: string;
    steps: Record<string, boolean>;
    stats?: Record<string, number>;
  }> {
    return this.request('POST', `/users/${encodeURIComponent(uid)}/delete`, {
      body: payload,
    });
  }

  listDeletionRequests(status = 'all'): Promise<{ items: DeletionRequestRecord[] }> {
    return this.request('GET', '/deletion-requests', {
      query: { status },
    });
  }

  listAuditLogs(params: {
    limit?: number;
    pageToken?: string | null;
    actionType?: string | null;
    targetUid?: string | null;
  } = {}): Promise<{ items: AuditLogEntry[]; nextCursor: string | null; hasMore: boolean }> {
    return this.request('GET', '/audit-logs', {
      query: params,
    });
  }
}
