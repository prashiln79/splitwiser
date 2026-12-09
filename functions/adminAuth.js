'use strict';

class AdminAuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Counts enabled administrators in Firebase Authentication based solely on
 * server-provisioned custom claims (`customClaims.admin === true`).
 */
async function countAdminUsers(authAdmin) {
  let adminCount = 0;
  let adminUids = [];
  let pageToken = undefined;

  do {
    const res = await authAdmin.listUsers(1000, pageToken);
    for (const u of res.users) {
      if (u.customClaims?.admin === true && !u.disabled) {
        adminCount += 1;
        adminUids.push(u.uid);
      }
    }
    pageToken = res.pageToken;
  } while (pageToken);

  return { adminCount, adminUids };
}

/**
 * Verifies the Bearer Firebase ID Token on every privileged backend request.
 * Uses checkRevoked = true, rejects expired/revoked tokens (401), disabled accounts (403),
 * and any user lacking the `admin: true` Firebase Auth custom claim (403).
 * Never trusts client Firestore documents for admin authorization.
 */
async function verifyAdminRequest(req, { authAdmin }) {
  const authHeader = req?.headers?.authorization || req?.headers?.Authorization || '';
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    throw new AdminAuthError(401, 'auth/missing-token', 'Missing Bearer Firebase ID token.');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new AdminAuthError(401, 'auth/missing-token', 'Empty Bearer Firebase ID token.');
  }

  let decoded;
  try {
    decoded = await authAdmin.verifyIdToken(token, true);
  } catch (err) {
    const code = err?.code || 'auth/invalid-id-token';
    if (code === 'auth/id-token-expired' || code === 'auth/id-token-revoked') {
      throw new AdminAuthError(401, code, 'Administrator session has expired or been revoked. Please sign in again.');
    }
    throw new AdminAuthError(401, code, 'Invalid Firebase ID token.');
  }

  if (decoded?.admin !== true) {
    throw new AdminAuthError(403, 'auth/admin-claim-required', 'Forbidden: administrator custom claim required.');
  }

  let actorRecord;
  try {
    actorRecord = await authAdmin.getUser(decoded.uid);
  } catch {
    throw new AdminAuthError(401, 'auth/user-not-found', 'Administrator Auth account no longer exists.');
  }

  if (actorRecord.disabled) {
    throw new AdminAuthError(403, 'auth/user-disabled', 'Administrator account is disabled.');
  }

  if (actorRecord.customClaims?.admin !== true) {
    throw new AdminAuthError(403, 'auth/admin-claim-revoked', 'Administrator privileges have been revoked.');
  }

  return {
    uid: actorRecord.uid,
    email: actorRecord.email || decoded.email || null,
    displayName: actorRecord.displayName || null,
    authTime: decoded.auth_time || null,
  };
}

/**
 * Asserts protection against self-deletion/disablement, target admin modification,
 * and deletion of the last remaining administrator.
 */
async function assertTargetCanBeModifiedByAdmin({ authAdmin, actorUid, targetUid, actionLabel = 'modify' }) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw new AdminAuthError(400, 'invalid-target-uid', 'Valid target UID is required.');
  }
  if (actorUid === targetUid) {
    throw new AdminAuthError(
      403,
      'admin/self-operation-blocked',
      `Administrators cannot ${actionLabel} their own account through ordinary user management.`
    );
  }

  let targetAuth = null;
  try {
    targetAuth = await authAdmin.getUser(targetUid);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') {
      throw err;
    }
  }

  if (targetAuth?.customClaims?.admin === true) {
    const { adminCount } = await countAdminUsers(authAdmin);
    if (adminCount <= 1) {
      throw new AdminAuthError(
        403,
        'admin/last-admin-protected',
        'Blocked: at least one active administrator account must be preserved at all times.'
      );
    }
    throw new AdminAuthError(
      403,
      'admin/target-is-admin',
      'Administrator accounts cannot be deleted or disabled through ordinary user management.'
    );
  }

  return { targetAuth };
}

module.exports = {
  AdminAuthError,
  countAdminUsers,
  verifyAdminRequest,
  assertTargetCanBeModifiedByAdmin,
};
