import * as SQLite from 'expo-sqlite';
import { createAsyncMutex } from './transactionQueue';

let dbInstance: SQLite.SQLiteDatabase | null = null;
let initPromise: Promise<SQLite.SQLiteDatabase> | null = null;
const dbWriteMutex = createAsyncMutex();

const DB_NAME = 'splitwiser_offline.db';

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) {
    return dbInstance;
  }
  if (!initPromise) {
    initPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA foreign_keys = ON;

        -- Users Table
        CREATE TABLE IF NOT EXISTS local_users (
          uid TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT,
          is_anonymous INTEGER NOT NULL DEFAULT 0,
          photo_url TEXT,
          updated_at INTEGER NOT NULL
        );

        -- Groups Table
        CREATE TABLE IF NOT EXISTS local_groups (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          join_code TEXT,
          created_by TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          image_url TEXT,
          banner_url TEXT,
          icon TEXT,
          group_type TEXT DEFAULT 'home',
          is_personal INTEGER NOT NULL DEFAULT 0,
          member_ids_json TEXT NOT NULL DEFAULT '[]',
          settings_json TEXT,
          updated_at INTEGER NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Group Members Table
        CREATE TABLE IF NOT EXISTS local_group_members (
          group_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'member',
          joined_at INTEGER NOT NULL,
          image_url TEXT,
          PRIMARY KEY (group_id, user_id)
        );

        -- Expenses Table
        CREATE TABLE IF NOT EXISTS local_expenses (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL,
          created_by TEXT NOT NULL,
          paid_by TEXT NOT NULL,
          description TEXT NOT NULL,
          amount REAL NOT NULL,
          split_type TEXT NOT NULL,
          splits_json TEXT NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          tags_json TEXT NOT NULL DEFAULT '[]',
          category_id TEXT,
          subcategory_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Settlements Table
        CREATE TABLE IF NOT EXISTS local_settlements (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL,
          from_user_id TEXT NOT NULL,
          to_user_id TEXT NOT NULL,
          from_user_name TEXT NOT NULL,
          to_user_name TEXT NOT NULL,
          amount REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          status TEXT NOT NULL DEFAULT 'completed',
          note TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL DEFAULT 0,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Currency Conversions Table
        CREATE TABLE IF NOT EXISTS local_currency_conversions (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL,
          created_by TEXT NOT NULL,
          source_currency TEXT NOT NULL,
          target_currency TEXT NOT NULL,
          source_amount_minor INTEGER NOT NULL,
          target_amount_minor INTEGER NOT NULL,
          exchange_rate REAL NOT NULL,
          rate_timestamp INTEGER NOT NULL,
          rate_source TEXT NOT NULL,
          note TEXT,
          created_at INTEGER NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Friendships Table
        CREATE TABLE IF NOT EXISTS local_friendships (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          friend_id TEXT NOT NULL,
          friend_name TEXT NOT NULL,
          friend_email TEXT,
          friend_photo_url TEXT,
          status TEXT NOT NULL DEFAULT 'accepted',
          initiated_by TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Expense Comments Table
        CREATE TABLE IF NOT EXISTS local_expense_comments (
          id TEXT PRIMARY KEY,
          expense_id TEXT NOT NULL,
          group_id TEXT,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          text TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL DEFAULT 0,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Group Budgets Table
        CREATE TABLE IF NOT EXISTS local_group_budgets (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL,
          amount REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          period_type TEXT NOT NULL DEFAULT 'monthly',
          start_date INTEGER NOT NULL,
          end_date INTEGER,
          category_budgets_json TEXT NOT NULL DEFAULT '[]',
          warning_thresholds_json TEXT NOT NULL DEFAULT '[75,90,100]',
          created_by TEXT NOT NULL,
          updated_by TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          sync_status TEXT NOT NULL DEFAULT 'synced',
          is_deleted INTEGER NOT NULL DEFAULT 0
        );

        -- Durable Budget Threshold Notification Deduplication Table
        CREATE TABLE IF NOT EXISTS local_budget_alert_states (
          budget_id TEXT NOT NULL,
          period_key TEXT NOT NULL,
          threshold INTEGER NOT NULL,
          notified_at INTEGER NOT NULL,
          PRIMARY KEY (budget_id, period_key, threshold)
        );

        -- Durable Synchronization Queue
        CREATE TABLE IF NOT EXISTS sync_queue (
          id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_attempt_at INTEGER,
          error_message TEXT,
          status TEXT NOT NULL DEFAULT 'pending'
        );

        -- Sync Metadata (cursors, last sync times, etc.)
        CREATE TABLE IF NOT EXISTS sync_metadata (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        -- Indexes for high-performance querying
        CREATE INDEX IF NOT EXISTS idx_expenses_group_created 
          ON local_expenses (group_id, is_deleted, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_expenses_active_created 
          ON local_expenses (is_deleted, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_expenses_sync_status 
          ON local_expenses (sync_status);

        CREATE INDEX IF NOT EXISTS idx_settlements_group_created 
          ON local_settlements (group_id, is_deleted, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_settlements_active_created 
          ON local_settlements (is_deleted, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_groups_active_updated 
          ON local_groups (is_deleted, updated_at DESC);

        CREATE INDEX IF NOT EXISTS idx_members_group 
          ON local_group_members (group_id);

        CREATE INDEX IF NOT EXISTS idx_friendships_user 
          ON local_friendships (user_id, is_deleted);

        CREATE INDEX IF NOT EXISTS idx_queue_status_created 
          ON sync_queue (status, created_at ASC);

        CREATE INDEX IF NOT EXISTS idx_conversions_group 
          ON local_currency_conversions (group_id, is_deleted, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_budgets_group 
          ON local_group_budgets (group_id, is_deleted, updated_at DESC);
      `);

      // Safe schema migrations for existing SQLite installations
      try {
        await db.execAsync(`ALTER TABLE local_settlements ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';`);
      } catch (_) {
        // Column already exists
      }

      // Add updated_at to local_settlements for incremental sync cursor support
      try {
        await db.execAsync(`ALTER TABLE local_settlements ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;`);
      } catch (_) {
        // Column already exists
      }

      // Backfill updated_at = created_at for existing settlement rows
      try {
        await db.execAsync(`UPDATE local_settlements SET updated_at = created_at WHERE updated_at = 0;`);
      } catch (_) {}

      // Add index on settlements updated_at for incremental sync queries
      try {
        await db.execAsync(`CREATE INDEX IF NOT EXISTS idx_settlements_updated ON local_settlements (group_id, updated_at ASC);`);
      } catch (_) {}

      // Add index on expenses updated_at for incremental sync queries
      try {
        await db.execAsync(`CREATE INDEX IF NOT EXISTS idx_expenses_updated ON local_expenses (group_id, updated_at ASC);`);
      } catch (_) {}

      // Add index on groups updated_at for incremental sync queries
      try {
        await db.execAsync(`CREATE INDEX IF NOT EXISTS idx_groups_updated ON local_groups (updated_at ASC);`);
      } catch (_) {}

      // Add is_personal and group_type to local_groups for personal group support
      try {
        await db.execAsync(`ALTER TABLE local_groups ADD COLUMN is_personal INTEGER NOT NULL DEFAULT 0;`);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_groups ADD COLUMN group_type TEXT DEFAULT 'home';`);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_groups ADD COLUMN settings_json TEXT;`);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_expenses ADD COLUMN category_id TEXT;`);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_expenses ADD COLUMN subcategory_id TEXT;`);
      } catch (_) {}

      // Group budgets & deduplicated threshold alert states tables
      try {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS local_group_budgets (
            id TEXT PRIMARY KEY,
            group_id TEXT NOT NULL,
            amount REAL NOT NULL,
            currency TEXT NOT NULL DEFAULT 'INR',
            period_type TEXT NOT NULL DEFAULT 'monthly',
            start_date INTEGER NOT NULL,
            end_date INTEGER,
            category_budgets_json TEXT NOT NULL DEFAULT '[]',
            warning_thresholds_json TEXT NOT NULL DEFAULT '[75,90,100]',
            created_by TEXT NOT NULL,
            updated_by TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            sync_status TEXT NOT NULL DEFAULT 'synced',
            is_deleted INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_budgets_group ON local_group_budgets (group_id, is_deleted, updated_at DESC);
          CREATE TABLE IF NOT EXISTS local_budget_alert_states (
            budget_id TEXT NOT NULL,
            period_key TEXT NOT NULL,
            threshold INTEGER NOT NULL,
            notified_at INTEGER NOT NULL,
            PRIMARY KEY (budget_id, period_key, threshold)
          );
        `);
      } catch (_) {}

      // Expense comments table, column migrations & indexes
      try {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS local_expense_comments (
            id TEXT PRIMARY KEY,
            expense_id TEXT NOT NULL,
            group_id TEXT,
            user_id TEXT NOT NULL,
            user_name TEXT NOT NULL,
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0,
            sync_status TEXT NOT NULL DEFAULT 'synced',
            is_deleted INTEGER NOT NULL DEFAULT 0
          );
        `);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_expense_comments ADD COLUMN group_id TEXT;`);
      } catch (_) {}
      try {
        await db.execAsync(`ALTER TABLE local_expense_comments ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;`);
      } catch (_) {}
      try {
        await db.execAsync(`
          UPDATE local_expense_comments
          SET group_id = (
            SELECT e.group_id FROM local_expenses e WHERE e.id = local_expense_comments.expense_id
          )
          WHERE group_id IS NULL;
          UPDATE local_expense_comments
          SET updated_at = created_at
          WHERE updated_at = 0;
        `);
      } catch (_) {}
      try {
        await db.execAsync(`
          CREATE INDEX IF NOT EXISTS idx_comments_expense ON local_expense_comments (expense_id, is_deleted, created_at ASC);
          CREATE INDEX IF NOT EXISTS idx_comments_group ON local_expense_comments (group_id, is_deleted, created_at ASC);
        `);
      } catch (_) {}

      // Local offline category prediction learning store
      try {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS local_category_learning (
            user_id TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            sync_status TEXT NOT NULL DEFAULT 'synced'
          );
        `);
      } catch (_) {}

      dbInstance = db;
      return db;
    })();
  }
  return initPromise;
}

/**
 * Serializes SQLite write transactions through an exclusive FIFO async mutex so
 * overlapping sync listeners or repositories never issue nested BEGIN/COMMIT calls.
 */
export async function runInTransaction<T>(
  task: (db: SQLite.SQLiteDatabase) => Promise<T>
): Promise<T> {
  return dbWriteMutex.runExclusive(async () => {
    const db = await getDatabase();
    let result!: T;
    await db.withTransactionAsync(async () => {
      result = await task(db);
    });
    return result;
  });
}

/**
 * Resets local data for testing or account logout isolation if needed.
 */
export async function clearLocalData(): Promise<void> {
  await dbWriteMutex.runExclusive(async () => {
    const db = await getDatabase();
    await db.execAsync(`
      DELETE FROM local_users;
      DELETE FROM local_groups;
      DELETE FROM local_group_members;
      DELETE FROM local_expenses;
      DELETE FROM local_settlements;
      DELETE FROM local_currency_conversions;
      DELETE FROM local_friendships;
      DELETE FROM local_expense_comments;
      DELETE FROM local_group_budgets;
      DELETE FROM local_budget_alert_states;
      DELETE FROM local_category_learning;
      DELETE FROM sync_queue;
      DELETE FROM sync_metadata;
      VACUUM;
    `);
  });
}

