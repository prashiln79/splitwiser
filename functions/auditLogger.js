'use strict';

const crypto = require('crypto');

const AUDIT_COLLECTION_PATH = 'splitwiser/admin/auditLogs';

/**
 * Generates deterministic or unique audit log entry and persists it in an append-only
 * Firestore collection inaccessible to clients via Security Rules.
 */
async function recordAuditLog(db, {
  actorUid,
  actorEmail = null,
  targetUid = null,
  actionType,
  reason = '',
  result = '',
  status = 'success',
  metadata = {},
  actionId = null,
  serverTimestamp = null,
}) {
  if (!db) throw new Error('Firestore instance is required for audit logging.');
  if (!actorUid) throw new Error('actorUid is required for audit logging.');
  if (!actionType) throw new Error('actionType is required for audit logging.');

  const resolvedActionId = actionId || `audit_${Date.now()}_${crypto.randomUUID()}`;
  const docRef = db.collection(AUDIT_COLLECTION_PATH).doc(resolvedActionId);

  const sanitizedMeta = {};
  if (metadata && typeof metadata === 'object') {
    for (const [k, v] of Object.entries(metadata)) {
      if (v !== undefined) {
        sanitizedMeta[k] = v;
      }
    }
  }

  const entry = {
    auditId: resolvedActionId,
    actionId: resolvedActionId,
    actorUid,
    actorEmail,
    targetUid,
    actionType,
    timestamp: serverTimestamp ? serverTimestamp() : new Date(),
    reason: String(reason || '').trim(),
    result: String(result || '').trim(),
    status,
    metadata: sanitizedMeta,
  };

  // Use create() when id is newly generated, or set with merge:false so audit entries are strictly append-only
  await docRef.set(entry);
  return {
    ...entry,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Cursor-paginated read-only audit log query. No delete or update endpoints are exposed.
 */
async function listAuditLogs(db, {
  limit = 50,
  cursorId = null,
  actionType = null,
  targetUid = null,
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
  let q = db.collection(AUDIT_COLLECTION_PATH);

  if (actionType && actionType !== 'all') {
    q = q.where('actionType', '==', String(actionType));
  }
  if (targetUid) {
    q = q.where('targetUid', '==', String(targetUid));
  }

  q = q.orderBy('timestamp', 'desc');

  if (cursorId) {
    const cursorSnap = await db.collection(AUDIT_COLLECTION_PATH).doc(String(cursorId)).get();
    if (cursorSnap.exists) {
      q = q.startAfter(cursorSnap);
    }
  }

  const snap = await q.limit(safeLimit + 1).get();
  const hasMore = snap.docs.length > safeLimit;
  const pageDocs = hasMore ? snap.docs.slice(0, safeLimit) : snap.docs;

  const items = pageDocs.map((d) => {
    const data = d.data();
    let tsIso = null;
    if (data.timestamp?.toDate) {
      tsIso = data.timestamp.toDate().toISOString();
    } else if (data.timestamp instanceof Date) {
      tsIso = data.timestamp.toISOString();
    } else if (typeof data.timestamp === 'string') {
      tsIso = data.timestamp;
    }
    return {
      auditId: data.auditId || d.id,
      actionId: data.actionId || d.id,
      actorUid: data.actorUid || null,
      actorEmail: data.actorEmail || null,
      targetUid: data.targetUid || null,
      actionType: data.actionType || 'unknown',
      timestamp: tsIso,
      reason: data.reason || '',
      result: data.result || '',
      status: data.status || 'success',
      metadata: data.metadata || {},
    };
  });

  return {
    items,
    nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null,
    hasMore,
  };
}

module.exports = {
  AUDIT_COLLECTION_PATH,
  recordAuditLog,
  listAuditLogs,
};
