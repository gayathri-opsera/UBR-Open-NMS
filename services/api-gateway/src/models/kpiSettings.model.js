'use strict';
/**
 * KPI Platform Settings — WO-007 (REQ-07 §4.3)
 *
 * Platform-wide KPI configuration stored in MongoDB.  Only one document exists
 * (singleton pattern); if no document is present the caller reads defaults.
 *
 * Fields:
 *   kpiMaxPerDevice — maximum number of KPI parameters shown per device in
 *                     any summary or drilldown view.  Prevents UI overload and
 *                     controls backend query cost.  Range: 1–50, default 10.
 *
 *   taggingEnforcementLevel — 'warn' | 'block': whether missing mandatory tags
 *                     produce a warning banner (warn) or block device creation (block).
 *                     Default: 'warn' (non-breaking for existing flows).
 *
 * Access control (enforced at route level via ACTION_PERMISSIONS):
 *   Read:  admin, compliance, auditor
 *   Write: admin only
 */
const mongoose = require('mongoose');

const KpiSettingsSchema = new mongoose.Schema(
  {
    // Singleton sentinel — always 'global'
    _id: { type: String, default: 'global' },

    /**
     * Max KPI parameters visible per device.  Bounded: [1, 50].
     * Default matches legacy hard-coded constant in kpi.types.ts.
     */
    kpiMaxPerDevice: {
      type:    Number,
      default: 10,
      min:     [1, 'kpiMaxPerDevice must be at least 1'],
      max:     [50, 'kpiMaxPerDevice must be at most 50'],
    },

    /**
     * Tagging enforcement level.
     *   'warn'  — missing required tags emit a UI warning; device creation is allowed.
     *   'block' — missing required tags block device creation / onboarding (strict mode).
     */
    taggingEnforcementLevel: {
      type:    String,
      enum:    ['warn', 'block'],
      default: 'warn',
    },

    updatedBy: { type: String, default: null }, // userId of last writer
  },
  {
    // Let Mongoose add createdAt / updatedAt without overriding the custom _id.
    timestamps: true,
    // Use the kpi_settings collection; keep it consistent with Java service naming.
    collection: 'kpi_settings',
    // Prevent dot-notation surprise: a partial update to kpiMaxPerDevice must not
    // accidentally remove taggingEnforcementLevel.
    strict: true,
  }
);

module.exports = mongoose.model('KpiSettings', KpiSettingsSchema);
