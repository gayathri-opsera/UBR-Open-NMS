/**
 * migrate-dashboards-tagfilters.js — WO-012
 *
 * Migrates the `dashboards` MongoDB collection:
 *   - Adds `tagFilters: []` to all documents that do not already have it.
 *   - Preserves the legacy `scope` field for backward-compatible reads.
 *   - Adds `widgetLayout: []` to all documents that lack it (widget-grid prep).
 *
 * Usage:
 *   node scripts/migrate-dashboards-tagfilters.js [MONGO_URI] [DATABASE]
 *
 * Defaults:
 *   MONGO_URI = mongodb://localhost:27017
 *   DATABASE  = ubrnms
 *
 * Exit codes:
 *   0 — migration succeeded (or nothing to do)
 *   1 — migration failed
 *
 * Idempotent: safe to run multiple times; already-migrated documents are
 * skipped (the $exists check prevents no-op writes).
 */
'use strict';

const { MongoClient } = require('mongodb');

const MONGO_URI = process.argv[2] || 'mongodb://localhost:27017';
const DATABASE  = process.argv[3] || 'ubrnms';

async function migrate() {
  const client = new MongoClient(MONGO_URI, { connectTimeoutMS: 10_000 });
  try {
    await client.connect();
    const db  = client.db(DATABASE);
    const col = db.collection('dashboards');

    // 1. Add tagFilters to documents missing it
    const tagFiltersResult = await col.updateMany(
      { tagFilters: { $exists: false } },
      { $set: { tagFilters: [] } }
    );

    // 2. Add widgetLayout to documents missing it (future grid support)
    const widgetLayoutResult = await col.updateMany(
      { widgetLayout: { $exists: false } },
      { $set: { widgetLayout: [] } }
    );

    // 3. Ensure scope defaults to 'BOTH' where null/undefined (legacy safety)
    const scopeResult = await col.updateMany(
      { scope: { $in: [null, undefined] } },
      { $set: { scope: 'BOTH' } }
    );

    console.log('Migration complete:');
    console.log(`  tagFilters added:    ${tagFiltersResult.modifiedCount} documents`);
    console.log(`  widgetLayout added:  ${widgetLayoutResult.modifiedCount} documents`);
    console.log(`  scope defaulted:     ${scopeResult.modifiedCount} documents`);

    const totalDocs = await col.countDocuments();
    console.log(`  Total documents:     ${totalDocs}`);
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.close();
  }
}

migrate();
