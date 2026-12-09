import { Injectable, inject } from '@angular/core';
import { AdminDirectFirestoreService } from './admin-direct-firestore.service';
import type {
  AdminDashboardStats,
  AdminUserDetail,
  AuditLogEntry,
  DeletionEligibilityResult,
  DeletionRequestRecord,
  InactiveUsersResponse,
  PaginatedUsersResponse,
} from './admin.models';

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly directFs = inject(AdminDirectFirestoreService);

  getDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    rebuild?: boolean;
  } = {}): Promise<AdminDashboardStats> {
    return this.directFs.getDashboard(params);
  }

  rebuildDashboard(
    params: { range?: string; start?: string | null; end?: string | null; reason?: string } = {}
  ): Promise<AdminDashboardStats> {
    return this.directFs.rebuildDashboard(params);
  }

  listUsers(params: {
    limit?: number;
    pageToken?: string | null;
    search?: string;
    status?: string;
    accountType?: string;
    usageFilter?: string;
    registeredFrom?: string | null;
    registeredTo?: string | null;
    sortBy?: 'createdAt' | 'lastActiveAt';
    sortDir?: 'asc' | 'desc';
  } = {}): Promise<PaginatedUsersResponse> {
    return this.directFs.listUsers(params);
  }

  listInactiveUsers(params: {
    thresholdDays?: number;
    filter?: string;
    limit?: number;
    pageToken?: string | null;
  } = {}): Promise<InactiveUsersResponse> {
    return this.directFs.listInactiveUsers(params);
  }

  getUserDetail(uid: string): Promise<AdminUserDetail> {
    return this.directFs.getUserDetail(uid);
  }

  assessEligibility(uid: string): Promise<DeletionEligibilityResult> {
    return this.directFs.assessEligibility(uid);
  }

  transferOwnership(
    uid: string,
    payload: { groupId: string; newOwnerUid: string; reason: string }
  ): Promise<{ groupId: string; previousOwnerUid: string; newOwnerUid: string }> {
    return this.directFs.transferOwnership(uid, payload);
  }

  disableUser(uid: string, reason: string): Promise<{ uid: string; disabled: boolean }> {
    return this.directFs.disableUser(uid, reason);
  }

  enableUser(uid: string, reason: string): Promise<{ uid: string; disabled: boolean }> {
    return this.directFs.enableUser(uid, reason);
  }

  markForDeletion(
    uid: string,
    reason: string,
    gracePeriodDays = 14
  ): Promise<DeletionRequestRecord> {
    return this.directFs.markForDeletion(uid, reason, gracePeriodDays);
  }

  cancelDeletion(uid: string, reason: string): Promise<{ targetUid: string; status: string }> {
    return this.directFs.cancelDeletion(uid, reason);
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
    return this.directFs.executeDeletion(uid, payload);
  }

  listDeletionRequests(status = 'all'): Promise<{ items: DeletionRequestRecord[] }> {
    return this.directFs.listDeletionRequests(status);
  }

  listAuditLogs(params: {
    limit?: number;
    pageToken?: string | null;
    actionType?: string | null;
    targetUid?: string | null;
  } = {}): Promise<{ items: AuditLogEntry[]; nextCursor: string | null; hasMore: boolean }> {
    return this.directFs.listAuditLogs(params);
  }
}
