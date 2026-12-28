'use strict';
/**
 * KPI Platform Settings routes — WO-007 (REQ-07)
 *
 * GET  /api/v1/admin/kpi-settings      — read current settings (admin, compliance, auditor)
 * PUT  /api/v1/admin/kpi-settings      — update settings (admin only)
 *
 * Both routes are mounted under /api/v1/admin and therefore sit behind the
 * authenticate + requireRole middleware already applied in app.js.
 *
 * Action-level RBAC is enforced per route via checkActionPermission:
 *   read  → 'admin.settings.read'
 *   write → 'admin.settings.write' + 'admin.kpi_max.write' (for kpiMaxPerDevice)
 */
const { Router }              = require('express');
const KpiSettings             = require('../models/kpiSettings.model');
const { checkActionPermission } = require('../middleware/rbac.middleware');
const logger                  = require('../utils/logger');

const router = Router();

/** Default settings returned when no document exists yet (first boot). */
const DEFAULTS = { kpiMaxPerDevice: 10, taggingEnforcementLevel: 'warn' };

// ── GET /api/v1/admin/kpi-settings ───────────────────────────────────────────
router.get('/', async (req, res) => {
  if (!checkActionPermission('admin.settings.read', req.user)) {
    return res.status(403).json({
      code: 'FORBIDDEN_ACTION',
      message: "Role '" + req.user?.role + "' cannot read admin settings.",
    });
  }

  try {
    const doc = await KpiSettings.findById('global').lean();
    if (!doc) {
      // Return defaults; do not persist on read (lazy initialisation on first write).
      return res.json({ ...DEFAULTS, _id: 'global', isDefault: true });
    }
    return res.json({ ...doc, isDefault: false });
  } catch (err) {
    logger.error('kpiSettings GET failed', { err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to read KPI settings.' });
  }
});

// ── PUT /api/v1/admin/kpi-settings ───────────────────────────────────────────
router.put('/', async (req, res) => {
  if (!checkActionPermission('admin.settings.write', req.user)) {
    return res.status(403).json({
      code: 'FORBIDDEN_ACTION',
      message: "Role '" + req.user?.role + "' cannot write admin settings.",
    });
  }

  const { kpiMaxPerDevice, taggingEnforcementLevel } = req.body || {};

  // Validate kpiMaxPerDevice when provided
  if (kpiMaxPerDevice !== undefined) {
    // Requires additional kpi_max permission
    if (!checkActionPermission('admin.kpi_max.write', req.user)) {
      return res.status(403).json({
        code: 'FORBIDDEN_ACTION',
        message: "Role '" + req.user?.role + "' cannot change kpiMaxPerDevice.",
      });
    }
    const n = Number(kpiMaxPerDevice);
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      return res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: 'kpiMaxPerDevice must be an integer between 1 and 50.',
      });
    }
  }

  // Validate taggingEnforcementLevel when provided
  if (taggingEnforcementLevel !== undefined) {
    if (!checkActionPermission('admin.tagging_enforcement.write', req.user)) {
      return res.status(403).json({
        code: 'FORBIDDEN_ACTION',
        message: "Role '" + req.user?.role + "' cannot change taggingEnforcementLevel.",
      });
    }
    if (!['warn', 'block'].includes(taggingEnforcementLevel)) {
      return res.status(400).json({
        code: 'VALIDATION_ERROR',
        message: "taggingEnforcementLevel must be 'warn' or 'block'.",
      });
    }
  }

  const updateFields = {
    ...(kpiMaxPerDevice !== undefined         && { kpiMaxPerDevice: Number(kpiMaxPerDevice) }),
    ...(taggingEnforcementLevel !== undefined && { taggingEnforcementLevel }),
    updatedBy: req.user?.userId || null,
  };

  try {
    const doc = await KpiSettings.findByIdAndUpdate(
      'global',
      { $set: updateFields },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    logger.info('kpiSettings updated', {
      userId: req.user?.userId,
      role:   req.user?.role,
      fields: Object.keys(updateFields),
    });

    return res.json({ ...doc, isDefault: false });
  } catch (err) {
    if (err.name === 'ValidationError') {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: err.message });
    }
    logger.error('kpiSettings PUT failed', { err: err.message });
    return res.status(500).json({ code: 'DB_ERROR', message: 'Failed to update KPI settings.' });
  }
});

module.exports = router;
