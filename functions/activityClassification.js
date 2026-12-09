'use strict';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const DEFAULT_ACTIVITY_THRESHOLDS = Object.freeze({
  activeMaxDays: 29,
  recentInactiveMaxDays: 89,
  inactiveMaxDays: 179,
  deletionCandidateDays: 90,
  recentlyCreatedGraceDays: 14,
});

/**
 * Safely parses Firestore Timestamps, serialized {_seconds}/{seconds} objects,
 * numbers (Unix seconds or milliseconds), Date instances, and ISO strings.
 */
function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
    if (typeof value.toMillis === 'function') {
      const ms = value.toMillis();
      return Number.isFinite(ms) ? new Date(ms) : null;
    }
    const sec = value.seconds ?? value._seconds;
    if (typeof sec === 'number' && Number.isFinite(sec)) {
      const ns = value.nanoseconds ?? value._nanoseconds ?? 0;
      return new Date(sec * 1000 + Math.floor(ns / 1e6));
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Distinguish Unix seconds (< 1e12) from milliseconds (>= 1e12)
    return new Date(value < 1e12 ? value * 1000 : value);
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function diffDays(date, nowMs) {
  if (!date) return null;
  return Math.max(0, Math.floor((nowMs - date.getTime()) / MS_PER_DAY));
}

function normalizeThresholds(input) {
  const activeMaxDays = Math.max(1, Number(input?.activeMaxDays ?? DEFAULT_ACTIVITY_THRESHOLDS.activeMaxDays));
  const recentInactiveMaxDays = Math.max(
    activeMaxDays + 1,
    Number(input?.recentInactiveMaxDays ?? DEFAULT_ACTIVITY_THRESHOLDS.recentInactiveMaxDays)
  );
  const inactiveMaxDays = Math.max(
    recentInactiveMaxDays + 1,
    Number(input?.inactiveMaxDays ?? DEFAULT_ACTIVITY_THRESHOLDS.inactiveMaxDays)
  );
  const deletionCandidateDays = Math.max(
    1,
    Number(input?.deletionCandidateDays ?? DEFAULT_ACTIVITY_THRESHOLDS.deletionCandidateDays)
  );
  const recentlyCreatedGraceDays = Math.max(
    1,
    Number(input?.recentlyCreatedGraceDays ?? DEFAULT_ACTIVITY_THRESHOLDS.recentlyCreatedGraceDays)
  );
  return {
    activeMaxDays,
    recentInactiveMaxDays,
    inactiveMaxDays,
    deletionCandidateDays,
    recentlyCreatedGraceDays,
  };
}

/**
 * Classifies user activity without conflating Auth `lastSignInTime` with genuine
 * application usage (`lastActiveAt`). When historical telemetry is unavailable,
 * explicitly sets `activityDataUnavailable: true` instead of guessing.
 */
function classifyUserActivity({
  firestoreUser = null,
  authUser = null,
  deletionRequest = null,
  hasProductActivity = false,
  thresholds: rawThresholds = {},
  nowMs = Date.now(),
}) {
  const thresholds = normalizeThresholds(rawThresholds);

  const createdAt =
    parseTimestamp(firestoreUser?.createdAt) ||
    parseTimestamp(authUser?.metadata?.creationTime);
  const lastSignInAt = parseTimestamp(authUser?.metadata?.lastSignInTime);
  const lastAppActivityAt = parseTimestamp(firestoreUser?.lastActiveAt);

  const neverSignedIn = !lastSignInAt;
  const activityDataUnavailable = !lastAppActivityAt;
  const neverOpenedApp = Boolean(!lastAppActivityAt && !hasProductActivity && neverSignedIn);

  const daysSinceCreation = diffDays(createdAt, nowMs);
  const daysSinceSignIn = diffDays(lastSignInAt, nowMs);
  const daysSinceAppActivity = diffDays(lastAppActivityAt, nowMs);

  const isDisabled = Boolean(
    authUser?.disabled || firestoreUser?.accountStatus === 'disabled'
  );
  const pendingDeletion = Boolean(
    deletionRequest?.status === 'pending_deletion' ||
      firestoreUser?.accountStatus === 'pending_deletion'
  );

  const providerIds = Array.isArray(authUser?.providerData)
    ? authUser.providerData.map((p) => p.providerId).filter(Boolean)
    : [];
  const isAnonymous = Boolean(
    authUser
      ? (!authUser.email && !authUser.phoneNumber && providerIds.length === 0)
      : firestoreUser?.isAnonymous
  );
  const isGuest = isAnonymous || Boolean(firestoreUser?.isAnonymous && !authUser?.email);
  const isPermanent = !isGuest;

  const recentlyCreatedNotYetActive = Boolean(
    daysSinceCreation !== null &&
      daysSinceCreation <= thresholds.recentlyCreatedGraceDays &&
      !lastAppActivityAt
  );

  let classification = 'activity_unavailable';
  if (isDisabled) {
    classification = 'disabled';
  } else if (pendingDeletion) {
    classification = 'pending_deletion';
  } else if (daysSinceAppActivity !== null) {
    if (daysSinceAppActivity <= thresholds.activeMaxDays) {
      classification = 'active';
    } else if (daysSinceAppActivity <= thresholds.recentInactiveMaxDays) {
      classification = 'recently_inactive';
    } else if (daysSinceAppActivity <= thresholds.inactiveMaxDays) {
      classification = 'inactive';
    } else {
      classification = 'long_term_inactive';
    }
  } else if (recentlyCreatedNotYetActive) {
    classification = 'recently_created';
  } else {
    classification = 'activity_unavailable';
  }

  // Only flag as inactive deletion candidate when:
  // - Not disabled / pending admin already deleted
  // - Account has passed the newly-registered grace period
  // - Verified app inactivity >= deletionCandidateDays, OR legacy account older than threshold with zero app activity
  const effectiveInactiveDays =
    daysSinceAppActivity !== null
      ? daysSinceAppActivity
      : !recentlyCreatedNotYetActive && daysSinceCreation !== null && daysSinceSignIn !== null
      ? Math.min(daysSinceCreation, daysSinceSignIn)
      : !recentlyCreatedNotYetActive
      ? daysSinceCreation
      : null;

  const isDeletionCandidate = Boolean(
    !isDisabled &&
      !recentlyCreatedNotYetActive &&
      effectiveInactiveDays !== null &&
      effectiveInactiveDays >= thresholds.deletionCandidateDays
  );

  return {
    createdAt: createdAt ? createdAt.toISOString() : null,
    lastSignInAt: lastSignInAt ? lastSignInAt.toISOString() : null,
    lastAppActivityAt: lastAppActivityAt ? lastAppActivityAt.toISOString() : null,
    activityDataUnavailable,
    activityLabel: activityDataUnavailable ? 'Activity data unavailable' : null,
    daysSinceCreation,
    daysSinceSignIn,
    daysSinceAppActivity,
    effectiveInactiveDays,
    neverSignedIn,
    neverOpenedApp,
    recentlyCreatedNotYetActive,
    isDisabled,
    pendingDeletion,
    isGuest,
    isPermanent,
    classification,
    isDeletionCandidate,
  };
}

module.exports = {
  MS_PER_DAY,
  DEFAULT_ACTIVITY_THRESHOLDS,
  parseTimestamp,
  normalizeThresholds,
  classifyUserActivity,
};
