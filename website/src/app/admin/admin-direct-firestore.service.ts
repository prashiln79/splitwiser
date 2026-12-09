import { Injectable, inject } from '@angular/core';
import { AdminAuthService } from './admin-auth.service';
import {
  type AdminFirestoreContext,
  type FirestoreAdminEntry,
  runAddAdminRegistry,
  runAssessEligibility,
  runCancelDeletion,
  runDisableUser,
  runEnableUser,
  runExecuteDeletion,
  runGetDashboard,
  runGetUserDetail,
  runListAdminRegistry,
  runListAuditLogs,
  runListDeletionRequests,
  runListInactiveUsers,
  runListUsers,
  runMarkForDeletion,
  runPingFirestore,
  runRebuildDashboard,
  runRemoveAdminRegistry,
  runTransferOwnership,
} from './admin-firestore-engine';
import type {
  AdminDashboardStats,
  AdminUserDetail,
  AuditLogEntry,
  DeletionEligibilityResult,
  DeletionRequestRecord,
  InactiveUsersResponse,
  PaginatedUsersResponse,
} from './admin.models';

export type { FirestoreAdminEntry };

@Injectable({ providedIn: 'root' })
export class AdminDirectFirestoreService {
  private readonly authService = inject(AdminAuthService);

  private async getContext(): Promise<AdminFirestoreContext> {
    const identity = this.authService.adminIdentity();
    if (!identity) {
      throw new Error('Administrator sign-in is required.');
    }
    const { db, fs } = await this.authService.getFirestoreRuntime();
    return {
      db,
      fs,
      actor: { uid: identity.uid, email: identity.email },
      thresholds: this.authService.thresholds(),
    };
  }

  async getDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    rebuild?: boolean;
  } = {}): Promise<AdminDashboardStats> {
    return runGetDashboard(await this.getContext(), params);
  }

  async rebuildDashboard(params: {
    range?: string;
    start?: string | null;
    end?: string | null;
    reason?: string;
  } = {}): Promise<AdminDashboardStats> {
    return runRebuildDashboard(await this.getContext(), params);
  }

  async listUsers(params: {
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
    return runListUsers(await this.getContext(), params);
  }

  async listInactiveUsers(params: {
    thresholdDays?: number;
    filter?: string;
    limit?: number;
    pageToken?: string | null;
  } = {}): Promise<InactiveUsersResponse> {
    return runListInactiveUsers(await this.getContext(), params);
  }

  async assessEligibility(targetUid: string): Promise<DeletionEligibilityResult> {
    return runAssessEligibility(await this.getContext(), targetUid, true);
  }

  async getUserDetail(targetUid: string): Promise<AdminUserDetail> {
    return runGetUserDetail(await this.getContext(), targetUid);
  }

  async transferOwnership(
    targetUid: string,
    payload: { groupId: string; newOwnerUid: string; reason: string }
  ) {
    return runTransferOwnership(await this.getContext(), targetUid, payload);
  }

  async disableUser(targetUid: string, reason: string) {
    return runDisableUser(await this.getContext(), targetUid, reason);
  }

  async enableUser(targetUid: string, reason: string) {
    return runEnableUser(await this.getContext(), targetUid, reason);
  }

  async markForDeletion(
    targetUid: string,
    reason: string,
    gracePeriodDays = 14
  ): Promise<DeletionRequestRecord> {
    return runMarkForDeletion(await this.getContext(), targetUid, reason, gracePeriodDays);
  }

  async cancelDeletion(targetUid: string, reason: string) {
    return runCancelDeletion(await this.getContext(), targetUid, reason);
  }

  async executeDeletion(
    targetUid: string,
    payload: {
      operation: 'delete_auth_only' | 'anonymize_and_delete_auth' | 'delete_personal_and_auth';
      reason: string;
      confirmInput: string;
      manualFinancialOverride: boolean;
      idempotencyKey: string;
    }
  ) {
    return runExecuteDeletion(await this.getContext(), targetUid, payload);
  }

  async listDeletionRequests(status = 'all'): Promise<{ items: DeletionRequestRecord[] }> {
    const runtime = await this.authService.getFirestoreRuntime();
    return runListDeletionRequests(runtime, status);
  }

  async listAuditLogs(params: {
    limit?: number;
    pageToken?: string | null;
    actionType?: string | null;
    targetUid?: string | null;
  } = {}): Promise<{ items: AuditLogEntry[]; nextCursor: string | null; hasMore: boolean }> {
    const runtime = await this.authService.getFirestoreRuntime();
    return runListAuditLogs(runtime, params);
  }

  async pingFirestore(): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const started = performance.now();
    try {
      const runtime = await this.authService.getFirestoreRuntime();
      return await runPingFirestore(runtime);
    } catch (err: any) {
      const ms = Math.round(performance.now() - started);
      return { ok: false, latencyMs: ms, message: err?.message || 'Firestore ping failed' };
    }
  }

  async listAdminRegistry(): Promise<FirestoreAdminEntry[]> {
    const runtime = await this.authService.getFirestoreRuntime();
    return runListAdminRegistry(runtime);
  }

  async addAdminRegistry(email: string, note: string): Promise<void> {
    await runAddAdminRegistry(await this.getContext(), email, note);
  }

  async removeAdminRegistry(id: string): Promise<void> {
    await runRemoveAdminRegistry(await this.getContext(), id);
  }
}
