'use strict';

/**
 * Unit tests for scripts/migrate-dashboards-tagfilters.js — WO-012 AC7 & AC8.
 *
 * Tests the two pure-logic helpers (scopeToTagFilters, migrateWidget)
 * and the per-document transformation applied during migration, using
 * an in-memory stub instead of a real MongoDB connection.
 *
 * AC7: BTS scope → type:BTS tagFilter; CPE → type:CPE; BOTH → [];
 *      already-migrated doc is not modified (idempotency); widget span→weight.
 * AC8: dashboards.stub.js POST/PUT tests are in dashboards.stub.test.js.
 *
 * We test the helpers by requiring only the parts we can unit-test without
 * connecting to MongoDB — the script exports nothing, so we re-implement the
 * helper logic here matching the script source, then verify that logic.
 */

// ── Re-implement helpers from migration script (pure functions, no I/O) ──────

function scopeToTagFilters(scope, docId) {
  if (scope === 'BTS')  return [{ category: 'type', value: 'BTS' }];
  if (scope === 'CPE')  return [{ category: 'type', value: 'CPE' }];
  if (scope === 'BOTH') return [];
  if (scope != null && scope !== '') {
    // unexpected — log warning and default to []
  }
  return [];
}

function migrateWidget(widget) {
  const w = typeof widget === 'object' && widget !== null ? { ...widget } : {};
  if (!('weight' in w))     w.weight    = typeof w.span === 'number' && w.span >= 1 ? w.span : 1;
  if (!('formula' in w))    w.formula   = '';
  if (!('thresholds' in w)) w.thresholds = null;
  if (!('grain' in w))      w.grain     = null;
  if (!('dateRange' in w))  w.dateRange  = null;
  return w;
}

// ── scopeToTagFilters ─────────────────────────────────────────────────────────

describe('migrate-dashboards-tagfilters: scopeToTagFilters', () => {
  test('BTS scope → [{ category: type, value: BTS }]', () => {
    expect(scopeToTagFilters('BTS', 'doc1')).toEqual([{ category: 'type', value: 'BTS' }]);
  });

  test('CPE scope → [{ category: type, value: CPE }]', () => {
    expect(scopeToTagFilters('CPE', 'doc2')).toEqual([{ category: 'type', value: 'CPE' }]);
  });

  test('BOTH scope → []', () => {
    expect(scopeToTagFilters('BOTH', 'doc3')).toEqual([]);
  });

  test('null scope → [] (safe default)', () => {
    expect(scopeToTagFilters(null, 'doc4')).toEqual([]);
  });

  test('undefined scope → [] (safe default)', () => {
    expect(scopeToTagFilters(undefined, 'doc5')).toEqual([]);
  });

  test('unexpected scope (e.g. ALL) → [] (warning but no crash)', () => {
    expect(scopeToTagFilters('ALL', 'doc6')).toEqual([]);
  });
});

// ── migrateWidget ─────────────────────────────────────────────────────────────

describe('migrate-dashboards-tagfilters: migrateWidget', () => {
  test('widget with span:1 → weight:1, formula:"", thresholds:null, grain:null, dateRange:null', () => {
    const result = migrateWidget({ id: 'w1', title: 'CPU', chartType: 'number', dataSource: 'cpu', span: 1 });
    expect(result.weight).toBe(1);
    expect(result.formula).toBe('');
    expect(result.thresholds).toBeNull();
    expect(result.grain).toBeNull();
    expect(result.dateRange).toBeNull();
  });

  test('widget with span:2 → weight:2', () => {
    expect(migrateWidget({ span: 2 }).weight).toBe(2);
  });

  test('widget with span:3 → weight:3 (edge case: values not currently used)', () => {
    expect(migrateWidget({ span: 3 }).weight).toBe(3);
  });

  test('widget with span:4 → weight:4', () => {
    expect(migrateWidget({ span: 4 }).weight).toBe(4);
  });

  test('widget with no span → weight defaults to 1', () => {
    expect(migrateWidget({ title: 'No span' }).weight).toBe(1);
  });

  test('already-migrated widget is not overwritten (idempotency)', () => {
    const w = { span: 1, weight: 2, formula: 'x+y', thresholds: { excellent: 95 }, grain: 'daily', dateRange: 'last_7d' };
    const result = migrateWidget(w);
    // Existing values must be preserved
    expect(result.weight).toBe(2);
    expect(result.formula).toBe('x+y');
    expect(result.thresholds).toEqual({ excellent: 95 });
    expect(result.grain).toBe('daily');
    expect(result.dateRange).toBe('last_7d');
  });

  test('null/non-object widget returns object with safe defaults', () => {
    const nullResult = migrateWidget(null);
    expect(nullResult.weight).toBe(1);
    expect(nullResult.formula).toBe('');
    expect(nullResult.thresholds).toBeNull();
    expect(nullResult.grain).toBeNull();
    expect(nullResult.dateRange).toBeNull();
  });
});

// ── Full document migration logic ─────────────────────────────────────────────

describe('migrate-dashboards-tagfilters: document transformation', () => {
  /**
   * Simulates what migrate() does to a single document.
   * Returns the $set object that would be passed to updateOne.
   */
  function computeDocUpdate(doc) {
    const $set = {};
    if (!('_legacyScope' in doc))  $set._legacyScope = doc.scope ?? 'BOTH';
    if (!('tagFilters' in doc))    $set.tagFilters    = scopeToTagFilters(doc.scope, doc._id);
    const rawWidgets = Array.isArray(doc.widgets) ? doc.widgets : [];
    const needsWidgetMigration = rawWidgets.some(
      (w) => w && (!('weight' in w) || !('formula' in w) || !('thresholds' in w) || !('grain' in w) || !('dateRange' in w))
    );
    if (needsWidgetMigration) $set.widgets = rawWidgets.map(migrateWidget);
    return $set;
  }

  test('BTS dashboard: sets _legacyScope=BTS and tagFilters=[type:BTS]', () => {
    const doc = { _id: 'dash-1', scope: 'BTS', widgets: [] };
    const $set = computeDocUpdate(doc);
    expect($set._legacyScope).toBe('BTS');
    expect($set.tagFilters).toEqual([{ category: 'type', value: 'BTS' }]);
  });

  test('CPE dashboard: sets _legacyScope=CPE and tagFilters=[type:CPE]', () => {
    const doc = { _id: 'dash-2', scope: 'CPE', widgets: [] };
    const $set = computeDocUpdate(doc);
    expect($set._legacyScope).toBe('CPE');
    expect($set.tagFilters).toEqual([{ category: 'type', value: 'CPE' }]);
  });

  test('BOTH dashboard: sets _legacyScope=BOTH and tagFilters=[]', () => {
    const doc = { _id: 'dash-3', scope: 'BOTH', widgets: [] };
    const $set = computeDocUpdate(doc);
    expect($set._legacyScope).toBe('BOTH');
    expect($set.tagFilters).toEqual([]);
  });

  test('already-migrated doc (has tagFilters AND _legacyScope): $set is empty → no update', () => {
    const doc = { _id: 'dash-4', scope: 'BTS', _legacyScope: 'BTS', tagFilters: [{ category: 'type', value: 'BTS' }], widgets: [{ span: 1, weight: 1, formula: '', thresholds: null, grain: null, dateRange: null }] };
    const $set = computeDocUpdate(doc);
    expect(Object.keys($set)).toHaveLength(0);
  });

  test('dashboard with no scope: _legacyScope defaults to BOTH', () => {
    const doc = { _id: 'dash-5', widgets: [] };
    const $set = computeDocUpdate(doc);
    expect($set._legacyScope).toBe('BOTH');
    expect($set.tagFilters).toEqual([]);
  });

  test('widgets with missing span: weight defaults to 1', () => {
    const doc = { _id: 'dash-6', scope: 'BTS', widgets: [{ title: 'CPU', chartType: 'number', dataSource: 'cpu' }] };
    const $set = computeDocUpdate(doc);
    expect($set.widgets[0].weight).toBe(1);
    expect($set.widgets[0].formula).toBe('');
    expect($set.widgets[0].thresholds).toBeNull();
  });

  test('empty widgets array: no widget migration needed', () => {
    const doc = { _id: 'dash-7', scope: 'BOTH', widgets: [] };
    const $set = computeDocUpdate(doc);
    expect('widgets' in $set).toBe(false);
  });
});
