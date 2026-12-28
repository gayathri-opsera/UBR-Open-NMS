'use strict';

/**
 * Admin stub router — handles endpoints not yet backed by a dedicated microservice.
 * Serves real-ish mock data so the UI works fully during development.
 * Mounted at /api/v1/admin and /api/v1/organizations and /api/v1/nms
 */
const express  = require('express');
const mongoose = require('mongoose');
const router   = express.Router();

// ── In-memory stores (reset on gateway restart) ───────────────────────────────
let northboundConfig = {
  netcool:  { enabled: false, host: 'netcool.local', port: 9999, username: 'omnibus' },
  mycom:    { enabled: false, host: 'mycom.local',   port: 8080, apiKey: '' },
  mobinet:  { enabled: false, url: '',               apiKey: '' },
  syslog:   { enabled: false, host: 'siem.local',    port: 514,  protocol: 'UDP' },
  niam:     { enabled: false, ldapUrl: '',           baseDn: '',  bindDn: '' },
};

let backups = [];
let nextBackupId = 1;

let organizations = [
  { id: 'org-1', name: 'Airtel UBR — North',  description: 'Northern circle operations', createdAt: new Date().toISOString() },
  { id: 'org-2', name: 'Airtel UBR — South',  description: 'Southern circle operations', createdAt: new Date().toISOString() },
];

let hierarchies = {
  'org-1': [
    { id: 'hv-1', name: 'Haryana Network',  organizationId: 'org-1', description: 'Haryana state hierarchy', createdAt: new Date().toISOString() },
    { id: 'hv-2', name: 'Punjab Network',   organizationId: 'org-1', description: 'Punjab state hierarchy',   createdAt: new Date().toISOString() },
  ],
  'org-2': [
    { id: 'hv-3', name: 'Karnataka Network',organizationId: 'org-2', description: 'Karnataka state hierarchy',createdAt: new Date().toISOString() },
  ],
};

let networks = {
  'hv-1': [
    { id: 'net-1', name: 'Gurgaon Cluster',  hierarchyViewId: 'hv-1', organizationId: 'org-1', createdAt: new Date().toISOString() },
    { id: 'net-2', name: 'Faridabad Cluster', hierarchyViewId: 'hv-1', organizationId: 'org-1', createdAt: new Date().toISOString() },
  ],
  'hv-2': [
    { id: 'net-3', name: 'Chandigarh Cluster', hierarchyViewId: 'hv-2', organizationId: 'org-1', createdAt: new Date().toISOString() },
  ],
};

// ── /api/v1/admin/redundancy ──────────────────────────────────────────────────
router.get('/redundancy', (_req, res) => {
  const now = new Date().toISOString();
  res.json({
    sites: [
      {
        name: 'Site A — Primary', role: 'PRIMARY', ipAddress: '10.0.1.100',
        status: 'ACTIVE', syncStatus: 'IN_SYNC', lastSyncAt: now,
        cpuPct: Math.floor(20 + Math.random() * 15),
        memPct: Math.floor(35 + Math.random() * 20),
      },
      {
        name: 'Site B — Secondary', role: 'STANDBY', ipAddress: '10.0.2.100',
        status: 'STANDBY', syncStatus: 'IN_SYNC', lastSyncAt: now,
        cpuPct: Math.floor(8 + Math.random() * 10),
        memPct: Math.floor(25 + Math.random() * 15),
      },
    ],
    vipAddress: '10.0.0.100',
    heartbeatIntervalSec: 5,
    failoverThresholdMissed: 3,
    maxFailoverTimeSec: 60,
    dbReplication: 'Synchronous (MongoDB replica set)',
    dataLossTolerance: 'Zero (RPO = 0)',
  });
});

router.post('/redundancy/sync', (_req, res) => {
  res.json({ status: 'ok', message: 'Force sync triggered', triggeredAt: new Date().toISOString() });
});

router.post('/redundancy/switchover', (_req, res) => {
  res.json({ status: 'ok', message: 'Manual switchover initiated', triggeredAt: new Date().toISOString() });
});

// ── /api/v1/admin/backups ─────────────────────────────────────────────────────
router.get('/backups', (_req, res) => res.json(backups));

router.post('/backups', (req, res) => {
  const type = req.body?.type || 'FULL';
  const record = {
    id: `bkp-${nextBackupId++}`,
    name: `backup-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}-${type.toLowerCase()}`,
    createdAt: new Date().toISOString(),
    sizeBytes: Math.floor(50_000_000 + Math.random() * 200_000_000),
    status: 'COMPLETED',
    type,
  };
  backups.unshift(record);
  res.status(201).json(record);
});

router.post('/backups/:id/restore', (req, res) => {
  const b = backups.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: 'Backup not found' });
  res.json({ status: 'ok', message: `Restore from ${b.name} initiated`, startedAt: new Date().toISOString() });
});

router.delete('/backups/:id', (req, res) => {
  const before = backups.length;
  backups = backups.filter((x) => x.id !== req.params.id);
  if (backups.length === before) return res.status(404).json({ error: 'Backup not found' });
  res.status(204).end();
});

// ── /api/v1/admin/northbound ──────────────────────────────────────────────────
router.get('/northbound', (_req, res) => res.json(northboundConfig));

router.put('/northbound', (req, res) => {
  northboundConfig = { ...northboundConfig, ...req.body };
  res.json(northboundConfig);
});

// ── /api/v1/audit ─────────────────────────────────────────────────────────────
// Note: mounted separately at /api/v1/audit in app.js; this handles the case
// when the real audit service is unreachable.
const AUDIT_ACTIONS = ['LOGIN','LOGOUT','CREATE_USER','DELETE_USER','UPDATE_USER','RESET_PASSWORD',
  'PUSH_CONFIG','BULK_PUSH','FIRMWARE_UPGRADE','ACK_ALARM','CLEAR_ALARM','BACKUP_CREATE','REDUNDANCY_SYNC'];
const AUDIT_RESOURCES = ['USER','DEVICE','CONFIG','ALARM','BACKUP','REDUNDANCY'];

function makeAuditEntry(i) {
  const ts = new Date(Date.now() - i * 180_000).toISOString();
  const action = AUDIT_ACTIONS[i % AUDIT_ACTIONS.length];
  const resource = AUDIT_RESOURCES[i % AUDIT_RESOURCES.length];
  return {
    id: `audit-${i + 1}`,
    timestamp: ts,
    actor: i % 5 === 0 ? 'operator' : 'admin',
    action,
    resource,
    resourceId: `${resource.toLowerCase()}-${100 + i}`,
    outcome: i % 7 === 0 ? 'FAILURE' : 'SUCCESS',
    ipAddress: `10.0.${Math.floor(i / 10) % 10}.${50 + (i % 200)}`,
    detail: `${action} performed on ${resource}`,
  };
}
const AUDIT_LOG = Array.from({ length: 100 }, (_, i) => makeAuditEntry(i));

router.get('/audit-stub', (req, res) => {
  const limit = parseInt(req.query.limit || '50', 10);
  res.json(AUDIT_LOG.slice(0, limit));
});

// ── WO-025: Platform settings — MongoDB-backed (singleton pattern) ────────────
// In-memory fallback for dev; production uses MongoDB ubrnms.admin_settings

let _platformSettings = {
  location_tag_enforcement: 'warning',
  kpi_max_per_device: 5,
};

router.get('/settings', async (req, res) => {
  try {
    const db = mongoose && mongoose.connection && mongoose.connection.db;
    if (db) {
      const doc = await db.collection('admin_settings').findOne({ _id: 'platform' });
      if (doc) {
        const { _id, ...settings } = doc;
        return res.json({ location_tag_enforcement: 'warning', kpi_max_per_device: 5, ..._platformSettings, ...settings });
      }
    }
  } catch (_) { /* fall through to in-memory */ }
  res.json({ ..._platformSettings });
});

router.put('/settings', async (req, res) => {
  const { location_tag_enforcement, kpi_max_per_device } = req.body || {};

  // Validation
  if (location_tag_enforcement !== undefined &&
      !['warning', 'block'].includes(location_tag_enforcement)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: "location_tag_enforcement must be 'warning' or 'block'", field: 'location_tag_enforcement' });
  }
  if (kpi_max_per_device !== undefined) {
    const n = Number(kpi_max_per_device);
    if (!Number.isInteger(n) || n < 1 || n > 11) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'kpi_max_per_device must be an integer between 1 and 11', field: 'kpi_max_per_device' });
    }
  }

  const before = { ..._platformSettings };
  if (location_tag_enforcement !== undefined) _platformSettings.location_tag_enforcement = location_tag_enforcement;
  if (kpi_max_per_device !== undefined) _platformSettings.kpi_max_per_device = Number(kpi_max_per_device);

  // Persist to MongoDB (best-effort)
  try {
    const db = mongoose && mongoose.connection && mongoose.connection.db;
    if (db) {
      await db.collection('admin_settings').findOneAndUpdate(
        { _id: 'platform' },
        { $set: { ..._platformSettings, updatedAt: new Date().toISOString() } },
        { upsert: true },
      );
    }
  } catch (_) { /* non-fatal */ }

  res.json({ ..._platformSettings });
});

// ── WO-007 / WO-024: KPI settings ─────────────────────────────────────────────
let _kpiSettings = { kpiMaxPerDevice: 5, taggingEnforcementLevel: 'warn' };

router.get('/kpi-settings', (_req, res) => res.json({ ..._kpiSettings, isDefault: false }));

router.put('/kpi-settings', (req, res) => {
  const { kpiMaxPerDevice, taggingEnforcementLevel } = req.body || {};
  if (kpiMaxPerDevice !== undefined) {
    const n = Number(kpiMaxPerDevice);
    if (!Number.isInteger(n) || n < 1 || n > 11) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'kpiMaxPerDevice must be 1-11', field: 'kpiMaxPerDevice' });
    }
    _kpiSettings.kpiMaxPerDevice = n;
  }
  if (taggingEnforcementLevel !== undefined) {
    if (!['warn', 'block'].includes(taggingEnforcementLevel)) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: "taggingEnforcementLevel must be 'warn' or 'block'" });
    }
    _kpiSettings.taggingEnforcementLevel = taggingEnforcementLevel;
  }
  res.json({ ..._kpiSettings });
});

// ── WO-024: AI settings ───────────────────────────────────────────────────────
let _aiSettings = {
  llmProvider: 'openai',
  apiKeyRef: '',           // vault reference — NEVER the actual key
  modelName: 'gpt-4o',
  maxTokens: 1000,
  temperatureSetting: 0.3,
  insightCadenceMinutes: 60,
  selfHealingEnabled: false,
  selfHealingMode: 'suggest',
};

router.get('/ai-settings', (_req, res) => res.json({ ..._aiSettings }));

router.put('/ai-settings', (req, res) => {
  const allowed = ['llmProvider', 'apiKeyRef', 'modelName', 'maxTokens', 'temperatureSetting',
                   'insightCadenceMinutes', 'selfHealingEnabled', 'selfHealingMode'];
  for (const key of allowed) {
    if (req.body && req.body[key] !== undefined) {
      _aiSettings[key] = req.body[key];
    }
  }
  // NEVER log apiKeyRef value
  res.json({ ..._aiSettings });
});

module.exports = router;
