'use strict';
/**
 * User KPI Preferences — WO-008 (REQ-07)
 *
 * Per-user preferences for the KPI view.  Stored in MongoDB; one document per user.
 *
 * Fields:
 *   userId            — the owner; unique index matches JWT sub claim.
 *   pinnedMetrics     — ordered list of KPI param names the user has pinned to the top.
 *   hiddenMetrics     — metrics the user has explicitly hidden; never shown unless unpinned.
 *   defaultTimeRange  — the last-used or preferred time range ('1h','6h','24h','7d').
 *   defaultGranularity — preferred granularity override ('15MIN','1HOUR','DAILY', or null for auto).
 */
const mongoose = require('mongoose');

const KPI_PARAMS = [
  'cpuUtilization', 'memoryUtilization',
  'throughputUL', 'throughputDL', 'channelUtilization',
  'connectedClients', 'txPower', 'retryRate',
  'temperature', 'rssi', 'snr',
];

const TIME_RANGES   = ['1h', '6h', '24h', '7d'];
const GRANULARITIES = ['15MIN', '1HOUR', 'DAILY'];

const UserKpiPreferenceSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true, unique: true },

    /** KPI params shown first, in user-defined order. Subset of KPI_PARAMS. */
    pinnedMetrics: {
      type:    [String],
      default: [],
      validate: {
        validator: (arr) => arr.every((m) => KPI_PARAMS.includes(m)),
        message:   'pinnedMetrics contains unrecognised KPI param(s)',
      },
    },

    /** KPI params the user has hidden. Subset of KPI_PARAMS; must not overlap pinnedMetrics. */
    hiddenMetrics: {
      type:    [String],
      default: [],
      validate: {
        validator: (arr) => arr.every((m) => KPI_PARAMS.includes(m)),
        message:   'hiddenMetrics contains unrecognised KPI param(s)',
      },
    },

    /** Preferred time range; persisted so reopening the KPI page restores the last selection. */
    defaultTimeRange: {
      type:    String,
      enum:    [...TIME_RANGES, null],
      default: '24h',
    },

    /** Preferred granularity; null means auto-select based on time range. */
    defaultGranularity: {
      type:    String,
      enum:    [...GRANULARITIES, null],
      default: null,
    },

    // ── WO-008: Per-device metric selection ─────────────────────────────────
    // When present, overrides pinnedMetrics for the specified device.
    // Documents in the same collection with deviceId set represent per-device prefs;
    // documents without deviceId represent global (all-device) prefs.
    // The compound unique index on {userId, deviceId} ensures one doc per pair.
    deviceId: { type: String, default: null, index: true },

    /** Selected KPI params for this device (WO-008). */
    selectedMetrics: {
      type:    [String],
      default: [],
      validate: {
        validator: (arr) => arr.every((m) => KPI_PARAMS.includes(m)),
        message:   'selectedMetrics contains unrecognised KPI param(s)',
      },
    },
  },
  {
    timestamps: true,
    collection: 'user_kpi_preferences',
    strict:     true,
  }
);

// Compound post-save validation: pinnedMetrics ∩ hiddenMetrics must be ∅
UserKpiPreferenceSchema.pre('save', function (next) {
  const pinned = new Set(this.pinnedMetrics);
  const conflicts = this.hiddenMetrics.filter((m) => pinned.has(m));
  if (conflicts.length > 0) {
    return next(new Error(`Metrics cannot be both pinned and hidden: ${conflicts.join(', ')}`));
  }
  next();
});

// WO-008: Compound unique index on {userId, deviceId} for per-device preferences
// (deviceId=null for global preference doc, deviceId=<id> for per-device docs)
UserKpiPreferenceSchema.index({ userId: 1, deviceId: 1 }, { unique: true, sparse: false });

module.exports = mongoose.model('UserKpiPreference', UserKpiPreferenceSchema);
