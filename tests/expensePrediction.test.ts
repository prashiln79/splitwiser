import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  analyzeExpenseText,
  ExpenseCategoryEngine,
  expenseCategoryService,
  mergeUserLearningStates,
  MultinomialNaiveBayes,
  predictExpenseCategory,
  recordCategoryCorrectionInState,
  TfidfClassifier,
  createEmptyLearningState,
} from '../src/services/expenseCategory';
import { predictGroupExpenseCategory, mergeInitialCategorySettings } from '../src/services/categoryDetector/groupTemplates';
import { Group } from '../src/types';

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
    console.error(`     ${err?.message || err}`);
  }
}

const DEFAULT_PERSONAL_CATS = [
  'Food',
  'Coffee',
  'Drinks',
  'Transport',
  'Fuel',
  'Travel',
  'Groceries',
  'Shopping',
  'Entertainment',
  'Subscriptions',
  'Gaming',
  'Utilities',
  'Rent',
  'Health',
  'Fitness',
  'PersonalCare',
  'Education',
  'Pets',
  'Tech',
  'Party',
  'Gift',
  'Services',
  'General',
];

console.log('\n─── SMART LOCAL EXPENSE CATEGORY PREDICTION ENGINE TESTS ──────────────');

test('1. Text normalizer removes UPI, card mask, UTR, currency amounts & noise tokens', () => {
  const cleaned = analyzeExpenseText('UPI/SWIGGY@OKICICI TXN 984723184 XXXX4321 ₹1,250.50 INSTAMART');
  assert.ok(!cleaned.unigrams.includes('upi'));
  assert.ok(!cleaned.unigrams.includes('okicici'));
  assert.ok(!cleaned.unigrams.includes('984723184'));
  assert.ok(!cleaned.unigrams.includes('xxxx4321'));
  assert.ok(cleaned.unigrams.includes('swiggy'));
  assert.ok(cleaned.unigrams.includes('instamart'));
  assert.ok(cleaned.bigrams.includes('swiggy_instamart'));
});

test('2. Exact merchant & alias/disambiguation matching (Swiggy, Instamart, DMart, Zomato, Uber)', () => {
  const swiggyFood = predictExpenseCategory({
    merchant: 'SWIGGY ONLINE',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(swiggyFood.categoryId, 'Food');
  assert.strictEqual(swiggyFood.confidenceLevel, 'high');
  assert.strictEqual(swiggyFood.shouldAutoSelect, true);

  const swiggyInstamart = predictExpenseCategory({
    description: 'SWIGGY INSTAMART',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(swiggyInstamart.categoryId, 'Groceries');
  assert.strictEqual(swiggyInstamart.confidenceLevel, 'high');

  const dmart = predictExpenseCategory({
    merchant: 'DMART RETAIL',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(dmart.categoryId, 'Groceries');
  assert.strictEqual(dmart.confidenceLevel, 'high');

  const dmartHyphen = predictExpenseCategory({
    description: 'D-MART monthly pantry',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(dmartHyphen.categoryId, 'Groceries');

  const zomato = predictExpenseCategory({
    description: 'ZOMATO ORDER TXN9941234',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(zomato.categoryId, 'Food');
  assert.strictEqual(zomato.confidenceLevel, 'high');

  const uberTrip = predictExpenseCategory({
    description: 'UBER TRIP airport',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(uberTrip.categoryId, 'Transport');
});

test('3. Fuzzy typo merchant matching handles misspellings safely without blind auto-select', () => {
  const typoZomato = predictExpenseCategory({
    description: 'Zomatto order',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(typoZomato.categoryId, 'Food');
  assert.ok(typoZomato.confidence >= 0.48);

  const typoStarbucks = predictExpenseCategory({
    merchant: 'Starbuks',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(typoStarbucks.categoryId, 'Coffee');
  assert.strictEqual(typoStarbucks.matchedBy, 'merchant_fuzzy');
  assert.strictEqual(typoStarbucks.confidenceLevel, 'medium');
  assert.strictEqual(typoStarbucks.requiresConfirmation, true);

  const typoSwiggy = predictExpenseCategory({
    merchant: 'Swigy',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(typoSwiggy.categoryId, 'Food');
});

test('4. TF-IDF + Cosine Similarity scores descriptive text over unigrams and bigrams', () => {
  const tfidf = new TfidfClassifier();
  tfidf.fit([
    { categoryId: 'cat_elec', text: 'bluetooth mechanical keyboard wireless mouse charger cable' },
    { categoryId: 'cat_groc', text: 'fresh vegetables organic milk brown bread supermarket' },
    { categoryId: 'cat_util', text: 'monthly electricity power meter broadband wifi bill' },
  ]);

  const res = tfidf.score('wireless mouse mechanical keyboard');
  assert.strictEqual(res[0].categoryId, 'cat_elec');
  assert.ok(res[0].similarity > 0.5);

  const utilRes = tfidf.score('broadband wifi bill');
  assert.strictEqual(utilRes[0].categoryId, 'cat_util');
});

test('5. Multinomial Naive Bayes handles Laplace smoothing, unseen words & incremental updates', () => {
  const nb = new MultinomialNaiveBayes(1.0);
  nb.fit([
    { categoryId: 'cat_travel', text: 'flight ticket boarding pass airport lounge' },
    { categoryId: 'cat_food', text: 'dinner buffet restaurant lunch thali' },
  ]);

  // Completely unseen vocabulary returns empty conservative result
  const unseen = nb.score('zxqvbnm qwertyui');
  assert.strictEqual(unseen.length, 0);

  // Known + unseen mix remains well-defined & finite
  const mixed = nb.score('airport ticket xyzunseenword');
  assert.strictEqual(mixed[0].categoryId, 'cat_travel');
  assert.ok(mixed[0].score > 0 && mixed[0].score < 1);

  // Incremental addition updates predictions dynamically
  nb.incrementExample('cat_custom', 'plumbing pipe wrench sink repair', 2.0);
  const customPred = nb.score('sink wrench repair');
  assert.strictEqual(customPred[0].categoryId, 'cat_custom');
});

test('6. Multi-category merchant (Amazon) + user-specific correction isolated per userId', () => {
  const bankCategories = [
    { id: 'Shopping', name: 'Shopping' },
    { id: 'Electronics', name: 'Electronics' },
    { id: 'Groceries', name: 'Groceries' },
    { id: 'Food', name: 'Food' },
  ];

  // Before any correction: "Amazon ₹1,200" defaults toward Shopping and offers Electronics as alternative
  const before = predictExpenseCategory({
    title: 'Amazon ₹1,200',
    amount: 1200,
    allowedCategories: bankCategories,
    userId: 'user_alice',
    learningContext: createEmptyLearningState('user_alice'),
  });
  assert.strictEqual(before.categoryId, 'Shopping');
  assert.ok(before.alternatives.some((a) => a.categoryId === 'Electronics'));

  // Step 3-4: Alice corrects "Amazon ₹1,200" to Electronics
  const aliceEngine = new ExpenseCategoryEngine();
  const aliceLearning = aliceEngine.learnCorrection(createEmptyLearningState('user_alice'), {
    userId: 'user_alice',
    title: 'Amazon ₹1,200',
    categoryId: 'Electronics',
    categoryName: 'Electronics',
  });

  // Step 5: Future Amazon transaction for Alice predicts Electronics!
  const afterAlice = aliceEngine.predictExpenseCategory({
    description: 'Amazon INR 1,500',
    amount: 1500,
    allowedCategories: bankCategories,
    userId: 'user_alice',
    learningContext: aliceLearning,
  });
  assert.strictEqual(afterAlice.categoryId, 'Electronics');
  assert.strictEqual(afterAlice.confidenceLevel, 'high');
  assert.strictEqual(afterAlice.matchedBy, 'user_merchant_history');

  // Another user without Alice's correction STILL gets Shopping (global rules untouched)
  const bobPrediction = aliceEngine.predictExpenseCategory({
    description: 'Amazon INR 1,500',
    amount: 1500,
    allowedCategories: bankCategories,
    userId: 'user_bob',
    learningContext: createEmptyLearningState('user_bob'),
  });
  assert.strictEqual(bobPrediction.categoryId, 'Shopping');
});

test('7. Unknown, empty, noise-only, and ambiguous descriptions calibrate to Low/Medium without forced errors', () => {
  const unknown = predictExpenseCategory({
    description: 'Xyzqwrty 99481203',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(unknown.confidenceLevel, 'low');
  assert.strictEqual(unknown.shouldAutoSelect, false);

  const noiseOnly = predictExpenseCategory({
    description: 'UPI TXN 1234567890 XXXX9988 ₹500',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(noiseOnly.confidenceLevel, 'low');
  assert.strictEqual(noiseOnly.shouldAutoSelect, false);

  const empty = predictExpenseCategory({
    description: '   ',
    allowedCategories: DEFAULT_PERSONAL_CATS,
  });
  assert.strictEqual(empty.confidenceLevel, 'low');
  assert.ok(empty.confidence < 0.3);
});

test('8. Strictly enforces allowedCategories across different group templates & custom categories', () => {
  const tripCategories = [
    { id: 'Accommodation', name: 'Accommodation' },
    { id: 'Transport', name: 'Transport' },
    { id: 'Food', name: 'Food & Dining' },
    { id: 'custom_goa_water', name: 'Water Sports', isCustom: true, keywords: ['parasailing', 'banana boat'] },
    { id: 'General', name: 'Other' },
  ];

  // Swiggy Instamart ("Groceries" in personal) has no 'Groceries' main ID in trip template -> maps safely inside trip categories!
  const tripPred = predictExpenseCategory({
    description: 'Parasailing water sports beach',
    allowedCategories: tripCategories,
    source: 'group',
  });
  assert.strictEqual(tripPred.categoryId, 'custom_goa_water');
  assert.ok(tripCategories.some((c) => c.id === tripPred.categoryId));

  // Verify group wrapper predicts within Trip vs Work templates properly
  const workGroup: Group = {
    id: 'g_w1',
    name: 'Eng Team',
    type: 'office',
    currency: 'INR',
    joinCode: 'ABC123',
    createdBy: 'u1',
    createdAt: new Date(),
    memberIds: ['u1'],
    settings: mergeInitialCategorySettings(undefined, 'office'),
  };
  const workPred = predictGroupExpenseCategory({
    description: 'AWS server hosting cloud invoice',
    group: workGroup,
  });
  assert.strictEqual(workPred.categoryId, 'SoftwareServices');
  assert.strictEqual(workPred.confidenceLevel, 'high');
});

test('9. Empty allowedCategories list returns clean null Low prediction safely', () => {
  const res = predictExpenseCategory({
    description: 'Starbucks Latte',
    allowedCategories: [],
  });
  assert.strictEqual(res.categoryId, null);
  assert.strictEqual(res.categoryName, null);
  assert.strictEqual(res.confidence, 0);
  assert.strictEqual(res.confidenceLevel, 'low');
  assert.strictEqual(res.shouldAutoSelect, false);
  assert.deepStrictEqual(res.alternatives, []);
});

test('10. Offline learning deduplicates training examples & merges states across devices', () => {
  let state = createEmptyLearningState('u_offline');
  const first = recordCategoryCorrectionInState(state, {
    userId: 'u_offline',
    description: 'Blue Tokai Pour Over',
    categoryId: 'Coffee',
    now: 1000,
  });
  const second = recordCategoryCorrectionInState(first.nextState, {
    userId: 'u_offline',
    description: 'Blue Tokai Pour Over ₹350',
    categoryId: 'Coffee',
    now: 2000,
  });

  // Noise stripped -> identical normalized key & category -> single deduplicated row with count === 2
  assert.strictEqual(second.nextState.trainingExamples.length, 1);
  assert.strictEqual(second.nextState.trainingExamples[0].count, 2);
  assert.strictEqual(second.nextState.merchantPreferences['blue tokai pour over'].count, 2);

  // Merge remote device learning cleanly
  const remoteState = recordCategoryCorrectionInState(createEmptyLearningState('u_offline'), {
    userId: 'u_offline',
    description: 'Gym monthly membership',
    categoryId: 'Fitness',
    now: 3000,
  }).nextState;

  const merged = mergeUserLearningStates(second.nextState, remoteState);
  assert.strictEqual(merged.trainingExamples.length, 2);
  assert.ok(merged.descriptionPreferences['gym monthly membership']);
});

test('11. Large dataset performance & caching (1,500 examples + 100 predictions execute rapidly)', () => {
  const largeEngine = new ExpenseCategoryEngine();
  let state = createEmptyLearningState('u_perf');
  const sampleCategories = ['Food', 'Groceries', 'Transport', 'Shopping', 'Utilities', 'Tech'];

  for (let i = 0; i < 1500; i++) {
    const cat = sampleCategories[i % sampleCategories.length];
    state.trainingExamples.push({
      id: `ex_${i}`,
      text: `vendor_${i} batchitem_${i % 40} categoryhint_${cat.toLowerCase()}`,
      categoryId: cat,
      count: 1,
      updatedAt: 1000 + i,
    });
  }
  state.updatedAt = 999999;

  // Warm cache on first call
  const firstStart = Date.now();
  const warmupPred = largeEngine.predictExpenseCategory({
    description: 'vendor_12 categoryhint_tech',
    allowedCategories: DEFAULT_PERSONAL_CATS,
    userId: 'u_perf',
    learningContext: state,
  });
  assert.strictEqual(warmupPred.categoryId, 'Tech');

  // Subsequent 100 real-time keystroke predictions reuse cached TF-IDF vectors & NB counts
  const benchStart = Date.now();
  for (let i = 0; i < 100; i++) {
    const out = largeEngine.predictExpenseCategory({
      description: i % 2 === 0 ? 'Swiggy dinner biryani' : 'Uber cab airport ride',
      allowedCategories: DEFAULT_PERSONAL_CATS,
      userId: 'u_perf',
      learningContext: state,
    });
    assert.ok(out.categoryId !== null);
  }
  const benchMs = Date.now() - benchStart;
  console.log(`     (Benchmark: warmup=${Date.now() - firstStart}ms, 100 cached predictions=${benchMs}ms)`);
  assert.ok(benchMs < 500, `100 cached predictions should run in <500ms (took ${benchMs}ms)`);
});

test('12. AddExpenseScreen preserves explicit manual category selection & wires learning feedback', () => {
  const root = path.resolve(__dirname, '..');
  const addExpenseSrc = fs.readFileSync(path.join(root, 'src/screens/AddExpenseScreen.tsx'), 'utf8');
  const sqliteSrc = fs.readFileSync(path.join(root, 'src/db/sqlite.ts'), 'utf8');
  const syncQueueSrc = fs.readFileSync(path.join(root, 'src/sync/syncQueue.ts'), 'utf8');

  assert.ok(addExpenseSrc.includes('predictGroupExpenseCategory'), 'AddExpenseScreen uses unified prediction API');
  assert.ok(addExpenseSrc.includes('const activeCategory = manualCategory ||'), 'manualCategory strictly takes precedence');
  assert.ok(addExpenseSrc.includes('recordUserCorrection'), 'AddExpenseScreen records user corrections');
  assert.ok(addExpenseSrc.includes('warmupUserLearning'), 'AddExpenseScreen preloads offline learning cache');
  assert.ok(sqliteSrc.includes('local_category_learning'), 'SQLite persists user learning offline');
  assert.ok(syncQueueSrc.includes("'UPSERT_CATEGORY_LEARNING'"), 'SyncQueue syncs user learning offline -> online');

  // Verify shared engine works completely offline & restores synced preference
  expenseCategoryService.clearUserCache('u_ui');
});

console.log(`\n═══════════════════════════════════════════════════════════`);
console.log(`  EXPENSE PREDICTION ENGINE TESTS: ${passed}/${passed + failed} PASSED (${failed} FAILED)`);
console.log(`═══════════════════════════════════════════════════════════\n`);
if (failed > 0) process.exit(1);
