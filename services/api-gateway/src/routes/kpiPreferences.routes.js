'use strict';
/**
 * User KPI Preferences routes — WO-008 (REQ-07)
 *
 * GET  /api/v1/kpi/preferences          — read current user's preferences
 * PUT  /api/v1/kpi/preferences          — upsert current user's preferences
 * DELETE /api/v1/kpi/preferences        — reset to defaults (deletes the document)
 *
 * Routes are mounted AFTER authenticate in app.js; req.user is always present.
 * No additional role gate — every authenticated user owns their own preferences.
 */
const { Router }         = require('express');
const UserKpiPreference  = require('../models/userKpiPreference.model');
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

module.exports = router;
