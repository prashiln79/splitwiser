'use strict';

const { verifyAdminRequest, AdminAuthError, countAdminUsers } = require('./adminAuth');
const { recordAuditLog, listAuditLogs } = require('./auditLogger');
const {
  DELETION_REQUESTS_PATH,
  assessDeletionEligibility,
  transferGroupOwnership,
  disableUserAccount,
  enableUserAccount,
  markUserForDeletion,
  cancelMarkedDeletion,
  executeSafeUserDeletion,
} = require('./deletionEngine');
const {
  getDashboardStats,
  rebuildDashboardAndUserActivity,
  listPaginatedUsers,
  listInactiveUsers,
  getUserDetail,
} = require('./adminDashboardService');

const ALLOWED_ORIGINS = [
  'https://prashiln79.github.io',
  'http://localhost:4200',
  'http://localhost:4000',
  'http://127.0.0.1:4200',
];

function applyCors(req, res) {
  const origin = req.headers?.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '3600');
}

function sendJson(res, status, body) {
  res.status(status).json(body);
}

function parseQuery(req) {
  return req.query || {};
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}

function normalizePath(req) {
  let raw = req.path || req.url || '/';
  const qIdx = raw.indexOf('?');
  if (qIdx >= 0) raw = raw.slice(0, qIdx);
  // Strip optional /adminApi prefix when invoked locally
  raw = raw.replace(/^\/adminApi/, '') || '/';
  if (raw.length > 1 && raw.endsWith('/')) raw = raw.slice(0, -1);
  return raw;
}

/**
 * Creates a framework-agnostic request handler usable inside Firebase Cloud Functions
 * `https.onRequest` AND directly inside isolated HTTP integration tests.
 */
function createAdminHttpHandler({ db, authAdmin, serverTimestamp = null, arrayRemove = null }) {
  return async function handleAdminRequest(req, res) {
    applyCors(req, res);

    if (req.method === 'OPTIONS') {
      res.status(204).send('');
      return;
    }

    const cleanPath = normalizePath(req);
    const method = String(req.method || 'GET').toUpperCase();
    const q = parseQuery(req);
    const body = parseBody(req);

    try {
      // Every non-OPTIONS route enforces Firebase ID token + `admin: true` claim on server
      const adminActor = await verifyAdminRequest(req, { authAdmin });

      // GET /me
      if (method === 'GET' && cleanPath === '/me') {
        const { adminCount } = await countAdminUsers(authAdmin);
        return sendJson(res, 200, {
          admin: adminActor,
          adminCount,
        });
      }

      // POST /session/login-audit
      if (method === 'POST' && cleanPath === '/session/login-audit') {
        const audit = await recordAuditLog(db, {
          actorUid: adminActor.uid,
          actorEmail: adminActor.email,
          targetUid: adminActor.uid,
          actionType: 'admin_login',
          reason: 'Administrator authenticated on Splitwiser Admin Console',
          result: 'Authenticated via Firebase custom claim admin=true',
          status: 'success',
          serverTimestamp,
        });
        return sendJson(res, 200, { logged: true, audit });
      }

      // GET /dashboard
      if (method === 'GET' && cleanPath === '/dashboard') {
        const data = await getDashboardStats(
          { db, authAdmin, serverTimestamp },
          {
            range: q.range || '30d',
            start: q.start || null,
            end: q.end || null,
            forceRebuild: q.rebuild === 'true',
            thresholds: {
              activeMaxDays: q.activeMaxDays,
              recentInactiveMaxDays: q.recentInactiveMaxDays,
              inactiveMaxDays: q.inactiveMaxDays,
              deletionCandidateDays: q.deletionCandidateDays,
            },
          }
        );
        return sendJson(res, 200, data);
      }

      // POST /dashboard/rebuild
      if (method === 'POST' && cleanPath === '/dashboard/rebuild') {
        const rebuilt = await rebuildDashboardAndUserActivity(
          { db, authAdmin, serverTimestamp },
          {
            rangeOpts: { range: body.range || '30d', start: body.start, end: body.end },
            thresholds: body.thresholds || {},
          }
        );
        await recordAuditLog(db, {
          actorUid: adminActor.uid,
          actorEmail: adminActor.email,
          targetUid: null,
          actionType: 'dashboard_rebuilt',
          reason: body.reason || 'Manual metrics and activity summary rebuild',
          result: `Rebuilt stats across ${rebuilt.userStatistics.totalRegisteredUsers} users`,
          status: 'success',
          serverTimestamp,
        });
        return sendJson(res, 200, rebuilt);
      }

      // GET /users
      if (method === 'GET' && cleanPath === '/users') {
        const data = await listPaginatedUsers(
          { db, authAdmin },
          {
            limit: q.limit,
            pageToken: q.pageToken || null,
            search: q.search || '',
            status: q.status || 'all',
            accountType: q.accountType || 'all',
            registeredFrom: q.registeredFrom || null,
            registeredTo: q.registeredTo || null,
            sortBy: q.sortBy || 'createdAt',
            sortDir: q.sortDir || 'desc',
            thresholds: {
              activeMaxDays: q.activeMaxDays,
              recentInactiveMaxDays: q.recentInactiveMaxDays,
              inactiveMaxDays: q.inactiveMaxDays,
              deletionCandidateDays: q.deletionCandidateDays,
            },
          }
        );
        return sendJson(res, 200, data);
      }

      // GET /inactive
      if (method === 'GET' && cleanPath === '/inactive') {
        const data = await listInactiveUsers(
          { db, authAdmin },
          {
            thresholdDays: q.thresholdDays || 90,
            filter: q.filter || 'all',
            limit: q.limit || 25,
            pageToken: q.pageToken || null,
          }
        );
        return sendJson(res, 200, data);
      }

      // GET /deletion-requests
      if (method === 'GET' && cleanPath === '/deletion-requests') {
        const safeLimit = Math.min(Math.max(1, Number(q.limit) || 50), 100);
        let queryRef = db.collection(DELETION_REQUESTS_PATH);
        if (q.status && q.status !== 'all') {
          queryRef = queryRef.where('status', '==', String(q.status));
        }
        const snap = await queryRef.limit(safeLimit).get();
        const items = snap.docs
          .map((d) => ({ requestId: d.id, ...(d.data() || {}) }))
          .sort((a, b) => {
            const ta = a.requestedAt?.toDate ? a.requestedAt.toDate().getTime() : new Date(a.requestedAt || 0).getTime();
            const tb = b.requestedAt?.toDate ? b.requestedAt.toDate().getTime() : new Date(b.requestedAt || 0).getTime();
            return tb - ta;
          });
        return sendJson(res, 200, { items });
      }

      // GET /audit-logs (strictly read-only — no POST/DELETE/PATCH routes exist)
      if (method === 'GET' && cleanPath === '/audit-logs') {
        const logs = await listAuditLogs(db, {
          limit: q.limit,
          cursorId: q.pageToken || null,
          actionType: q.actionType || null,
          targetUid: q.targetUid || null,
        });
        return sendJson(res, 200, logs);
      }

      // User-specific routes: /users/:uid and /users/:uid/:action
      const userMatch = cleanPath.match(/^\/users\/([^/]+)(?:\/([^/]+))?$/);
      if (userMatch) {
        const targetUid = decodeURIComponent(userMatch[1]);
        const subAction = userMatch[2] || null;

        if (method === 'GET' && !subAction) {
          const detail = await getUserDetail({ db, authAdmin }, targetUid, adminActor.uid);
          return sendJson(res, 200, detail);
        }

        if (method === 'POST' && subAction === 'eligibility') {
          const eligibility = await assessDeletionEligibility(
            { db, authAdmin },
            targetUid,
            adminActor.uid
          );
          await recordAuditLog(db, {
            actorUid: adminActor.uid,
            actorEmail: adminActor.email,
            targetUid,
            actionType: 'account_reviewed',
            reason: body.reason || 'Deletion eligibility check run',
            result: `Eligibility: ${eligibility.eligibilityState}`,
            status: 'success',
            metadata: { eligibilityState: eligibility.eligibilityState, checks: eligibility.checks },
            serverTimestamp,
          });
          return sendJson(res, 200, eligibility);
        }

        if (method === 'POST' && subAction === 'transfer-ownership') {
          const resTransfer = await transferGroupOwnership(
            { db, authAdmin, serverTimestamp },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              groupId: body.groupId,
              newOwnerUid: body.newOwnerUid,
              reason: body.reason,
            }
          );
          return sendJson(res, 200, resTransfer);
        }

        if (method === 'POST' && subAction === 'disable') {
          const out = await disableUserAccount(
            { db, authAdmin, serverTimestamp },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              reason: body.reason,
            }
          );
          return sendJson(res, 200, out);
        }

        if (method === 'POST' && subAction === 'enable') {
          const out = await enableUserAccount(
            { db, authAdmin, serverTimestamp },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              reason: body.reason,
            }
          );
          return sendJson(res, 200, out);
        }

        if (method === 'POST' && subAction === 'mark-deletion') {
          const out = await markUserForDeletion(
            { db, authAdmin, serverTimestamp },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              reason: body.reason,
              gracePeriodDays: body.gracePeriodDays,
            }
          );
          return sendJson(res, 200, out);
        }

        if (method === 'POST' && subAction === 'cancel-deletion') {
          const out = await cancelMarkedDeletion(
            { db, authAdmin, serverTimestamp },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              reason: body.reason,
            }
          );
          return sendJson(res, 200, out);
        }

        if (method === 'POST' && subAction === 'delete') {
          const out = await executeSafeUserDeletion(
            { db, authAdmin, serverTimestamp, arrayRemove },
            {
              actorUid: adminActor.uid,
              actorEmail: adminActor.email,
              targetUid,
              operation: body.operation || 'anonymize_and_delete_auth',
              reason: body.reason,
              confirmInput: body.confirmInput,
              manualFinancialOverride: Boolean(body.manualFinancialOverride),
              idempotencyKey: body.idempotencyKey || null,
            }
          );
          return sendJson(res, 200, out);
        }
      }

      return sendJson(res, 404, {
        error: { code: 'not-found', message: `Admin endpoint ${method} ${cleanPath} not found.` },
      });
    } catch (err) {
      if (err instanceof AdminAuthError) {
        return sendJson(res, err.status, {
          error: { code: err.code, message: err.message },
        });
      }
      console.error('[adminApi] Internal error:', err);
      return sendJson(res, 500, {
        error: {
          code: err?.code || 'internal-error',
          message: err?.message || 'Unexpected backend error',
        },
      });
    }
  };
}

module.exports = {
  ALLOWED_ORIGINS,
  createAdminHttpHandler,
};
