import {
  collection,
  doc,
  addDoc,
  setDoc,
  deleteDoc,
  getDocs,
  query,
  orderBy,
  serverTimestamp,
  Unsubscribe,
  onSnapshot,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { Settlement } from '../types';
import { dispatchNotificationEvent } from './notificationService';
import { normalizeCurrencyCode } from '../utils/currency';
import { parseFirestoreDate } from '../utils/firestoreDate';

// ─── Path helpers ─────────────────────────────────────────────────────────────
// /splitwiser/data/groups/{groupId}/settlements/{settlementId}
const settlementsCol = (groupId: string) =>
  collection(db, 'splitwiser', 'data', 'groups', groupId, 'settlements');

function mapSettlement(id: string, data: Record<string, any>): Settlement {
  return {
    id,
    groupId: data.groupId,
    fromUserId: data.fromUserId,
    toUserId: data.toUserId,
    fromUserName: data.fromUserName,
    toUserName: data.toUserName,
    amount: data.amount,
    currency: data.currency ? normalizeCurrencyCode(data.currency) : 'INR',
    status: data.status ?? 'pending',
    createdAt: parseFirestoreDate(data.createdAt),
    note: data.note,
  };
}

export async function recordSettlement(
  groupId: string,
  fromUserId: string,
  toUserId: string,
  fromUserName: string,
  toUserName: string,
  amount: number,
  currency: string = 'INR',
  note?: string
): Promise<Settlement> {
  const normCurrency = normalizeCurrencyCode(currency);
  const ref = await addDoc(settlementsCol(groupId), {
    groupId,
    fromUserId,
    toUserId,
    fromUserName,
    toUserName,
    amount,
    currency: normCurrency,
    status: 'completed',
    createdAt: serverTimestamp(),
    note: note ?? null,
  });

  // Dispatch in-app notification to the recipient of the settlement
  try {
    if (toUserId && toUserId !== fromUserId) {
      dispatchNotificationEvent({
        type: 'settlement_created',
        actor: {
          id: fromUserId,
          name: fromUserName || 'A member',
        },
        groupId,
        settlementId: ref.id,
        targetUserIds: [toUserId],
        params: {
          actorName: fromUserName || 'A member',
          amount: String(amount),
        },
        dedupeKey: `settlement_created_${ref.id}`,
      }).catch((err) => console.warn('[recordSettlement] Notification dispatch failed:', err?.message));
    }
  } catch (e: any) {
    // Non-blocking
  }

  return {
    id: ref.id,
    groupId,
    fromUserId,
    toUserId,
    fromUserName,
    toUserName,
    amount,
    currency: normCurrency,
    status: 'completed',
    createdAt: new Date(),
    note,
  };
}

export async function getGroupSettlements(groupId: string): Promise<Settlement[]> {
  const snap = await getDocs(settlementsCol(groupId));
  return snap.docs
    .map((d) => mapSettlement(d.id, d.data()))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function updateSettlement(
  groupId: string,
  settlementId: string,
  updates: { amount?: number; currency?: string; note?: string | null }
): Promise<void> {
  const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', settlementId);
  await setDoc(
    ref,
    {
      ...(updates.amount !== undefined ? { amount: updates.amount } : {}),
      ...(updates.currency !== undefined ? { currency: normalizeCurrencyCode(updates.currency) } : {}),
      ...(updates.note !== undefined ? { note: updates.note ?? null } : {}),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function deleteSettlement(groupId: string, settlementId: string): Promise<void> {
  const ref = doc(db, 'splitwiser', 'data', 'groups', groupId, 'settlements', settlementId);
  await deleteDoc(ref);
}

export function subscribeToSettlements(
  groupId: string,
  callback: (settlements: Settlement[]) => void
): Unsubscribe {
  return onSnapshot(
    settlementsCol(groupId),
    (snap) => {
      const sorted = snap.docs
        .map((d) => mapSettlement(d.id, d.data()))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      callback(sorted);
    },
    (err) => {
      console.warn('[subscribeToSettlements] snapshot notice:', err?.message || err);
    }
  );
}
