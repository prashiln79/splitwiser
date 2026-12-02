import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { parseFirestoreDate, parseOptionalFirestoreDate } from '../src/utils/firestoreDate';
import { createAsyncMutex } from '../src/db/transactionQueue';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     ${err?.stack || err?.message || err}`);
  }
}

console.log('\n📅 Splitwiser Date Synchronization Regression Suite\n');

const NOV_28_ISO = '2026-11-28T14:25:00.000Z';
const NOV_28_MS = new Date(NOV_28_ISO).getTime();
const NOV_30_ISO = '2026-11-30T19:45:00.000Z';
const NOV_30_MS = new Date(NOV_30_ISO).getTime();

test('1. Numeric millis createdAt (left in Firestore by edited expense) recovers exact Nov 28-30 date, NOT Dec 1', () => {
  const parsed28 = parseFirestoreDate(NOV_28_MS);
  const parsed30 = parseFirestoreDate(NOV_30_MS);
  assert.strictEqual(parsed28.toISOString(), NOV_28_ISO);
  assert.strictEqual(parsed30.toISOString(), NOV_30_ISO);
  assert.strictEqual(parsed28.getUTCMonth(), 10); // November (0-indexed)
  assert.strictEqual(parsed28.getUTCDate(), 28);
  assert.strictEqual(parsed30.getUTCDate(), 30);
});

test('2. Parses Firestore Timestamp-like { toDate }, { toMillis }, plain { seconds, nanoseconds }, {_seconds}, Unix seconds, ISO strings', () => {
  const tsObj = { toDate: () => new Date(NOV_28_ISO) };
  assert.strictEqual(parseFirestoreDate(tsObj).toISOString(), NOV_28_ISO);

  const millisObj = { toMillis: () => NOV_30_MS };
  assert.strictEqual(parseFirestoreDate(millisObj).toISOString(), NOV_30_ISO);

  const sec = Math.floor(NOV_28_MS / 1000);
  assert.strictEqual(
    parseFirestoreDate({ seconds: sec, nanoseconds: 0 }).getTime(),
    sec * 1000
  );
  assert.strictEqual(
    parseFirestoreDate({ _seconds: sec, _nanoseconds: 500_000_000 }).getTime(),
    sec * 1000 + 500
  );

  // Unix seconds number
  assert.strictEqual(parseFirestoreDate(sec).getTime(), sec * 1000);

  // Numeric string & ISO string
  assert.strictEqual(parseFirestoreDate(String(NOV_28_MS)).toISOString(), NOV_28_ISO);
  assert.strictEqual(parseFirestoreDate(NOV_30_ISO).toISOString(), NOV_30_ISO);
});

test('3. Handles invalid/null/undefined inputs safely with fallback or undefined optional result', () => {
  const fallback = new Date(NOV_28_ISO);
  assert.strictEqual(parseOptionalFirestoreDate(null), undefined);
  assert.strictEqual(parseOptionalFirestoreDate(undefined), undefined);
  assert.strictEqual(parseOptionalFirestoreDate(''), undefined);
  assert.strictEqual(parseOptionalFirestoreDate('not-a-date'), undefined);
  assert.strictEqual(parseOptionalFirestoreDate(Number.NaN), undefined);
  assert.strictEqual(parseFirestoreDate(null, fallback).toISOString(), NOV_28_ISO);
  assert.strictEqual(parseFirestoreDate({ seconds: Number.NaN }, fallback).toISOString(), NOV_28_ISO);
});

test('4. syncQueue UPDATE_EXPENSE converts createdAt & updatedAt into Firestore Timestamps instead of raw numbers', () => {
  const root = path.resolve(__dirname, '..');
  const queueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');
  const updateBlockMatch = queueSrc.match(/case 'UPDATE_EXPENSE': \{([\s\S]*?)break;/);
  assert.ok(updateBlockMatch, 'UPDATE_EXPENSE block must exist');
  const block = updateBlockMatch[1];
  assert.ok(block.includes('toFirestoreTimestamp(createdAt)'), 'UPDATE_EXPENSE converts createdAt via toFirestoreTimestamp');
  assert.ok(block.includes('cleanUpdates.createdAt = parsedCreatedAt'), 'UPDATE_EXPENSE writes Timestamp for createdAt');
  assert.ok(block.includes('toFirestoreTimestamp(updatedAt)'), 'UPDATE_EXPENSE converts updatedAt safely');
});

test('5. All remote Firestore readers use parseFirestoreDate rather than brittle ?.toDate()', () => {
  const root = path.resolve(__dirname, '..');
  const readerFiles = [
    'src/sync/syncService.ts',
    'src/services/expenses.ts',
    'src/services/settlements.ts',
    'src/services/groups.ts',
    'src/services/friendService.ts',
    'src/services/activityService.ts',
  ];

  for (const rel of readerFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(src.includes('parseFirestoreDate'), `${rel} imports & uses parseFirestoreDate`);
    assert.ok(
      !/\.toDate\s*\?\s*.*new Date\(\)/.test(src),
      `${rel} must not retain bare data.*.toDate ? ... : new Date() fallback`
    );
    assert.ok(
      !/\.toDate\(\)\s*\?\?\s*new Date\(\)/.test(src),
      `${rel} must not retain unsafe data.*.toDate() ?? new Date() call`
    );
  }
});

test('6. SQLite remote upserts preserve & update created_at on conflict and Home hydrates settlements on fresh login', () => {
  const root = path.resolve(__dirname, '..');
  const expRepo = fs.readFileSync(path.join(root, 'src/repositories/expenseRepository.ts'), 'utf8');
  const setRepo = fs.readFileSync(path.join(root, 'src/repositories/settlementRepository.ts'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(root, 'src/screens/HomeScreen.tsx'), 'utf8');

  assert.ok(expRepo.includes('local.created_at === createdAtMs'), 'upsertRemoteExpenses checks created_at change');
  assert.ok(expRepo.includes('created_at = excluded.created_at'), 'upsertRemoteExpenses updates created_at on conflict');
  assert.ok(setRepo.includes('local.created_at === createdAtMs'), 'upsertRemoteSettlements checks created_at change');
  assert.ok(setRepo.includes('created_at = excluded.created_at'), 'upsertRemoteSettlements updates created_at on conflict');
  assert.ok(homeSrc.includes('getGroupSettlements(group.id)'), 'HomeScreen hydrates remote settlements on cold start');
  assert.ok(homeSrc.includes('upsertRemoteSettlements(group.id, remS)'), 'HomeScreen persists remote settlements locally');
});

test('7. All SQLite multi-write repositories use serialized runInTransaction instead of overlapping withTransactionAsync', () => {
  const root = path.resolve(__dirname, '..');
  const repos = [
    'src/repositories/expenseRepository.ts',
    'src/repositories/settlementRepository.ts',
    'src/repositories/groupRepository.ts',
    'src/repositories/budgetRepository.ts',
    'src/repositories/friendRepository.ts',
  ];

  for (const rel of repos) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(src.includes('runInTransaction('), `${rel} uses runInTransaction mutex wrapper`);
    assert.ok(!src.includes('.withTransactionAsync('), `${rel} must not call unserialized withTransactionAsync directly`);
  }

  const syncSvcSrc = fs.readFileSync(path.join(root, 'src/sync/syncService.ts'), 'utf8');
  assert.ok(
    !syncSvcSrc.includes("orderBy('updatedAt', 'asc')"),
    'syncUserGroups avoids unindexed composite memberIds + updatedAt Firestore query'
  );
  assert.ok(
    syncSvcSrc.includes('inFlightUserGroupSyncs'),
    'syncUserGroups deduplicates overlapping sync calls per user'
  );
});

async function runAsyncTests() {
  try {
    const mutex = createAsyncMutex();
    let activeCount = 0;
    let maxConcurrent = 0;
    const order: string[] = [];

    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const t1 = mutex.runExclusive(async () => {
      activeCount++;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      await delay(15);
      order.push('t1');
      activeCount--;
    });

    const t2 = mutex
      .runExclusive(async () => {
        activeCount++;
        maxConcurrent = Math.max(maxConcurrent, activeCount);
        await delay(5);
        order.push('t2-fail');
        activeCount--;
        throw new Error('simulated tx rollback');
      })
      .catch(() => {});

    const t3 = mutex.runExclusive(async () => {
      activeCount++;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      await delay(5);
      order.push('t3');
      activeCount--;
    });

    await Promise.all([t1, t2, t3]);

    assert.strictEqual(maxConcurrent, 1, 'AsyncMutex must strictly serialize overlapping transactions');
    assert.deepStrictEqual(order, ['t1', 't2-fail', 't3'], 'AsyncMutex executes FIFO and recovers after errors');
    passed++;
    console.log('  ✅ [PASS] 8. SQLite AsyncMutex serializes concurrent transactions and recovers after failures');
  } catch (err: any) {
    failed++;
    console.error('  ❌ [FAIL] 8. SQLite AsyncMutex serializes concurrent transactions and recovers after failures');
    console.error(`     ${err?.stack || err?.message || err}`);
  }

  console.log(`\n📅 Date Sync Tests: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAsyncTests();
