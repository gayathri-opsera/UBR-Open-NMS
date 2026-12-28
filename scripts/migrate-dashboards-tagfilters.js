/**
 * migrate-dashboards-tagfilters.js — WO-012
 *
 * Migrates the ubrnms_config.custom_dashboards MongoDB collection:
 *
 *   1. Copies the legacy `scope` field to `_legacyScope` (once, for rollback safety).
 *   2. Derives `tagFilters` from scope using the BTS/CPE/BOTH mapping
 *      (skipped if tagFilters already exists — idempotency guard).
 *   3. Extends each widget subdocument with:
 *      weight (from span), formula, thresholds, grain, dateRange.
 *
 * Scope → tagFilters mapping:
 *   'BTS'  → [{ category: 'type', value: 'BTS' }]
 *   'CPE'  → [{ category: 'type', value: 'CPE' }]
 *   'BOTH' → []
 *   other  → [] (warning logged)
 *
 * Usage:
 *   MONGO_URI=mongodb://localhost:27017 node scripts/migrate-dashboards-tagfilters.js
 *   node scripts/migrate-dashboards-tagfilters.js  (uses MONGO_URI env var or default)
 *
 * Exit codes:
 *   0 — migration succeeded (or nothing to do)
 *   1 — migration failed (fatal connection error)
 *
 * Idempotent: documents with tagFilters already set are not modified.
 * Per-document try/catch: a malformed document is logged and skipped.
 */
'use strict';

const { MongoClient } = require('mongodb');

const MONGO_URI  = process.env.MONGO_URI || process.argv[2] || 'mongodb://localhost:27017';
const DB_NAME    = process.env.MONGO_DB   || process.argv[3] || 'ubrnms_config';
const COLLECTION = 'custom_dashboards';

// ── Helper: map legacy scope → tagFilters array ───────────────────────────────
function scopeToTagFilters(scope, docId) {
  if (scope === 'BTS')  return [{ category: 'type', value: 'BTS' }];
  if (scope === 'CPE')  return [{ category: 'type', value: 'CPE' }];
  if (scope === 'BOTH') return [];
  // Unexpected scope — emit warning, default to empty (safe)
  if (scope != null && scope !== '') {
    console.warn(`  [WARN] doc ${docId}: unexpected scope '${scope}' — defaulting tagFilters to []`);
  }
  return [];
}

// ── Helper: migrate a single widget to include extended fields ─────────────────
function migrateWidget(widget) {
  const w = typeof widget === 'object' && widget !== null ? { ...widget } : {};
  if (!('weight' in w))     w.weight    = typeof w.span === 'number' && w.span >= 1 ? w.span : 1;
  if (!('formula' in w))    w.formula   = '';
  if (!('thresholds' in w)) w.thresholds = null;
  if (!('grain' in w))      w.grain     = null;
  if (!('dateRange' in w))  w.dateRange  = null;
  return w;
}

// ── Main migration ─────────────────────────────────────────────────────────────
async function migrate() {
  const client = new MongoClient(MONGO_URI, { connectTimeoutMS: 10_000 });
  let migrated = 0;
  let skipped  = 0;
  let errors   = 0;

  try {
    await client.connect();
    console.log(`Connected to MongoDB. Database: ${DB_NAME}, Collection: ${COLLECTION}`);

    const col    = client.db(DB_NAME).collection(COLLECTION);
    const total  = await col.countDocuments();
    console.log(`Found ${total} document(s) in ${COLLECTION}`);

    // Cursor-based iteration — avoids loading all docs into memory (edge case: 1000+ dashboards)
    const cursor = col.find({});

    for await (const doc of cursor) {
      try {
        const docId = doc._id;

        // Idempotency: skip if already migrated
        if ('tagFilters' in doc && '_legacyScope' in doc) {
          skipped++;
          continue;
        }

        const $set = {};

        // 1. Preserve legacy scope in _legacyScope (write once)
        if (!('_legacyScope' in doc)) {
          $set._legacyScope = doc.scope ?? 'BOTH';
        }

        // 2. Derive tagFilters from scope (write once)
        if (!('tagFilters' in doc)) {
          $set.tagFilters = scopeToTagFilters(doc.scope, docId);
        }

        // 3. Migrate widget array — only update if any widget is missing extended fields
        const rawWidgets = Array.isArray(doc.widgets) ? doc.widgets : [];
        const needsWidgetMigration = rawWidgets.some(
          (w) => w && (!('weight' in w) || !('formula' in w) || !('thresholds' in w) || !('grain' in w) || !('dateRange' in w))
        );
        if (needsWidgetMigration || rawWidgets.length === 0 && !('tagFilters' in doc)) {
          $set.widgets = rawWidgets.map(migrateWidget);
        }

        if (Object.keys($set).length > 0) {
          await col.updateOne({ _id: docId }, { $set });
          migrated++;
        } else {
          skipped++;
        }
      } catch (docErr) {
        errors++;
        console.error(`  [ERROR] doc ${doc._id}: ${docErr.message}`);
        // Continue with next document — per-document error isolation
      }
    }

    console.log('\nMigration complete:');
    console.log(`  migrated: ${migrated} document(s)`);
    console.log(`  skipped:  ${skipped} document(s) (already migrated or no changes needed)`);
    console.log(`  errors:   ${errors} document(s) (see above for details)`);
    console.log(`  total:    ${total} document(s)`);
  } catch (fatalErr) {
    console.error('Fatal migration error:', fatalErr.message);
    process.exit(1);
  } finally {
    await client.close();
  }
}

migrate();
