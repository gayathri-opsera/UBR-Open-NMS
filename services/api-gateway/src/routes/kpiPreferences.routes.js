'use strict';
/**
 * User KPI Preferences routes — WO-008 (REQ-07)
 *
 * Global preferences (per-user, all devices):
 *   GET    /api/v1/kpi/preferences          — read pinned/hidden metrics, default time range
 *   PUT    /api/v1/kpi/preferences          — upsert preferences
 *   DELETE /api/v1/kpi/preferences          — reset to defaults
 *
 * Per-device preferences (per-user per-device metric selection):
 *   GET    /api/v1/kpi/preferences/:deviceId — read selected metrics for a device
 *   PUT    /api/v1/kpi/preferences/:deviceId — upsert selected metrics (enforces kpi_max limit)
 *
 * Routes are mounted AFTER authenticate in app.js; req.user is always present.
 * No additional role gate — every authenticated user owns their own preferences.
 */
const { Router }         = require('express');
const UserKpiPreference  = require('../models/userKpiPreference.model');
const KpiSettings        = require('../models/kpiSettings.model');
const logger             = require('../utils/logger');

const router = Router();

const KPI_PARAMS   = new Set([
  'cpuUtilization', 'memoryUtilization',
  'throughputUL', 'throughputDL', 'channelUtilization',
  'connectedClients', 'txPower', 'retryRate',
  'temperature', 'rssi', 'snr',
]);
const TIME_RANGES   = new Set(['1h', '6h', '24h', '7d']);
const GRANULARITIES = new Set(['15MIN', '1HOUR', 'DAILY']);

/** Build a default-preference response when no document exists. */
function defaultPrefs(userId) {
  return {
    userId,
    pinnedMetrics:      [],
    hiddenMetrics:      [],
    defaultTimeRange:   '24h',
    defaultGranularity: null,
    isDefault:          true,
  };
}

// ── GET /api/v1/kpi/preferences ──────────────────────────────────────────────
router.get('/preferences', async (req, res) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ code: 'UNAUTHENTICATED' });

  try {
    const doc = await UserKpiPreference.findOne({ userId }).lean();
    if (!doc) return res.json(defaultPrefs(userId));
    return res.json({ ...doc, isDefault: false });
  } catch (err) {
    logger.error('kpiPreferences GET failed', { userId, err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to read KPI preferences.' });
  }
});

// ── PUT /api/v1/kpi/preferences ──────────────────────────────────────────────
router.put('/preferences', async (req, res) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ code: 'UNAUTHENTICATED' });

  const { pinnedMetrics, hiddenMetrics, defaultTimeRange, defaultGranularity } = req.body || {};

  // Validation helpers
  const isMetricArr = (arr) => Array.isArray(arr) && arr.every((m) => KPI_PARAMS.has(m));

  if (pinnedMetrics !== undefined && !isMetricArr(pinnedMetrics)) {
    return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'pinnedMetrics must be an array of valid KPI param names.' });
  }
  if (hiddenMetrics !== undefined && !isMetricArr(hiddenMetrics)) {
    return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'hiddenMetrics must be an array of valid KPI param names.' });
  }
  if (defaultTimeRange !== undefined && !TIME_RANGES.has(defaultTimeRange)) {
    return res.status(400).json({ code: 'VALIDATION_ERROR', message: "defaultTimeRange must be one of: 1h, 6h, 24h, 7d." });
  }
  if (defaultGranularity !== undefined && defaultGranularity !== null && !GRANULARITIES.has(defaultGranularity)) {
    return res.status(400).json({ code: 'VALIDATION_ERROR', message: "defaultGranularity must be one of: 15MIN, 1HOUR, DAILY, or null." });
  }

  // Check pinned/hidden overlap
  const pinned = Array.isArray(pinnedMetrics) ? pinnedMetrics : [];
  const hidden = Array.isArray(hiddenMetrics) ? hiddenMetrics : [];
  const overlap = pinned.filter((m) => hidden.includes(m));
  if (overlap.length > 0) {
    return res.status(400).json({
      code:    'VALIDATION_ERROR',
      message: `Metrics cannot be both pinned and hidden: ${overlap.join(', ')}`,
    });
  }

  const update = {
    ...(pinnedMetrics      !== undefined && { pinnedMetrics }),
    ...(hiddenMetrics      !== undefined && { hiddenMetrics }),
    ...(defaultTimeRange   !== undefined && { defaultTimeRange }),
    ...(defaultGranularity !== undefined && { defaultGranularity }),
  };

  try {
    const doc = await UserKpiPreference.findOneAndUpdate(
      { userId },
      { $set: update },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    return res.json({ ...doc, isDefault: false });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: err.message });
    }
    logger.error('kpiPreferences PUT failed', { userId, err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to save KPI preferences.' });
  }
});

// ── DELETE /api/v1/kpi/preferences ───────────────────────────────────────────
router.delete('/preferences', async (req, res) => {
  const userId = req.user?.userId;
  if (!userId) return res.status(401).json({ code: 'UNAUTHENTICATED' });

  try {
    await UserKpiPreference.deleteOne({ userId });
    return res.json(defaultPrefs(userId));
  } catch (err) {
    logger.error('kpiPreferences DELETE failed', { userId, err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to reset KPI preferences.' });
  }
});

// ── Per-device: GET /preferences/:deviceId ───────────────────────────────────
router.get('/preferences/:deviceId', async (req, res) => {
  const userId   = req.user?.userId;
  const deviceId = req.params.deviceId?.trim();
  if (!userId) return res.status(401).json({ code: 'UNAUTHENTICATED' });
  if (!deviceId) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'deviceId is required.' });

  try {
    const doc = await UserKpiPreference.findOne({ userId, deviceId }).lean();
    if (!doc) {
      return res.json({ userId, deviceId, selectedMetrics: [] });
    }
    return res.json(doc);
  } catch (err) {
    logger.error('kpiPreferences device GET failed', { userId, deviceId, err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to read device KPI preferences.' });
  }
});

// ── Per-device: PUT /preferences/:deviceId ───────────────────────────────────
router.put('/preferences/:deviceId', async (req, res) => {
  const userId   = req.user?.userId;
  const deviceId = req.params.deviceId?.trim();
  if (!userId) return res.status(401).json({ code: 'UNAUTHENTICATED' });
  if (!deviceId) return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'deviceId is required.' });

  const { selectedMetrics } = req.body || {};
  if (!Array.isArray(selectedMetrics)) {
    return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'selectedMetrics must be an array.' });
  }

  // Validate each metric name
  const invalid = selectedMetrics.filter((m) => !KPI_PARAMS.has(m));
  if (invalid.length > 0) {
    return res.status(400).json({
      code:    'VALIDATION_ERROR',
      message: `Unknown KPI metric(s): ${invalid.join(', ')}. Valid params: ${[...KPI_PARAMS].join(', ')}`,
    });
  }

  // Deduplicate
  const deduped = [...new Set(selectedMetrics)];

  // Enforce kpi_max_per_device limit from admin settings
  let maxPerDevice = 5; // safe default
  try {
    const settings = await KpiSettings.findById('global').lean();
    if (settings?.kpiMaxPerDevice) maxPerDevice = settings.kpiMaxPerDevice;
  } catch {
    // DB error reading settings — use default; preference write still succeeds
  }

  if (deduped.length > maxPerDevice) {
    return res.status(400).json({
      code:    'VALIDATION_ERROR',
      message: `Cannot select more than ${maxPerDevice} metrics (current limit: ${maxPerDevice})`,
    });
  }

  try {
    const doc = await UserKpiPreference.findOneAndUpdate(
      { userId, deviceId },
      { $set: { selectedMetrics: deduped, updatedAt: new Date() } },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    return res.json(doc);
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: err.message });
    }
    logger.error('kpiPreferences device PUT failed', { userId, deviceId, err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to save device KPI preferences.' });
  }
});

module.exports = router;
