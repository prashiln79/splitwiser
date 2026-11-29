import * as Crypto from 'expo-crypto';
import { getDatabase } from '../db/sqlite';

export interface ExpenseComment {
  id: string;
  expenseId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: Date;
  syncStatus?: 'pending' | 'synced' | 'failed';
  isDeleted?: boolean;
}

interface LocalExpenseCommentRow {
  id: string;
  expense_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: number;
  sync_status: string;
  is_deleted: number;
}

export async function getExpenseCommentsLocal(
  expenseId: string
): Promise<ExpenseComment[]> {
  const database = await getDatabase();
  const rows = await database.getAllAsync<LocalExpenseCommentRow>(
    `SELECT * FROM local_expense_comments 
     WHERE expense_id = ? AND is_deleted = 0 
     ORDER BY created_at ASC`,
    [expenseId]
  );

  return rows.map((r) => ({
    id: r.id,
    expenseId: r.expense_id,
    userId: r.user_id,
    userName: r.user_name,
    text: r.text,
    createdAt: new Date(r.created_at),
    syncStatus: r.sync_status as any,
    isDeleted: Boolean(r.is_deleted),
  }));
}

export async function addExpenseCommentLocal(
  expenseId: string,
  userId: string,
  userName: string,
  text: string
): Promise<ExpenseComment> {
  const database = await getDatabase();
  const id = Crypto.randomUUID();
  const now = Date.now();

  await database.runAsync(
    `INSERT INTO local_expense_comments (
      id, expense_id, user_id, user_name, text, created_at, sync_status, is_deleted
    ) VALUES (?, ?, ?, ?, ?, ?, 'synced', 0)`,
    [id, expenseId, userId, userName, text.trim(), now]
  );

  return {
    id,
    expenseId,
    userId,
    userName,
    text: text.trim(),
    createdAt: new Date(now),
    syncStatus: 'synced',
    isDeleted: false,
  };
}

export async function deleteExpenseCommentLocal(commentId: string): Promise<void> {
  const database = await getDatabase();
  await database.runAsync(
    `UPDATE local_expense_comments SET is_deleted = 1 WHERE id = ?`,
    [commentId]
  );
}
