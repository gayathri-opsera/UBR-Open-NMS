'use strict';

/**
 * Device write stub — handles POST/PUT/DELETE for /api/v1/devices.
 * Also handles GET /api/v1/devices to merge Java inventory results (BTS/CPE)
 * with IDU devices that only exist in MongoDB (ubrnms_inventory).
 */
const express  = require('express');
const mongoose = require('mongoose');
const http     = require('http');
const router   = express.Router();
const tagLib = require('../lib/deviceTags');
const { writeAuditEntry, appendStatusHistory, resolveCombination } = require('./deviceTypeCombinations.stub');

const MONGO_URI  = process.env.MONGO_URI
  || process.env.MONGO_URL
  || 'mongodb://mongodb:27017/ubr_nms';
const COLLECTION = 'devices';

// Derive inventory DB URI (ubrnms_inventory) from the main MONGO_URI
function buildInvUri() {
  const base = process.env.MONGO_URI || process.env.MONGO_URL || 'mongodb://mongodb:27017/ubrnms';
  return base.replace(/\/[^/?]+(\?|$)/, '/ubrnms_inventory$1');
}

let _col    = null;
let _invCol = null;
let _invConn = null;

async function getCol() {
  if (_col) return _col;
  if (mongoose.connection.readyState === 1) {
    _col = mongoose.connection.db.collection(COLLECTION);
    return _col;
  }
  const conn = await mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 5000 }).asPromise();
  _col = conn.db.collection(COLLECTION);
  return _col;
}

async function getInvCol() {
  if (_invCol) return _invCol;
  if (!_invConn) {
    _invConn = await mongoose.createConnection(buildInvUri(), { serverSelectionTimeoutMS: 5000 }).asPromise();
  }
  _invCol = _invConn.db.collection('devices');
  return _invCol;
}

getCol().catch((err) => console.error('[devices-stub] MongoDB connect failed:', err.message));
getInvCol().catch((err) => console.error('[devices-stub] Inventory MongoDB connect failed:', err.message));

// Lazy-load topology stub for cache invalidation after DELETE.
// Require is deferred to avoid a circular-dependency issue at module load time.
function bustTopologyCache() {
  try {
    // eslint-disable-next-line global-require
    require('./topology.stub').bustTopologyCache();
  } catch {
    /* topology stub may not be loaded yet — safe to ignore */
  }
}

/** Fetch a page from the Java inventory service (internal call) */
function fetchFromJava(query) {
  const invUrl = process.env.INVENTORY_SERVICE_URL || 'http://nms-inventory:8082';
  const qs = new URLSearchParams(query).toString();
  const url = new URL(`/api/v1/devices${qs ? '?' + qs : ''}`, invUrl);
  return new Promise((resolve, reject) => {
    http.get(url.href, { timeout: 8000 }, (res) => {
      let raw = '';
      res.on('data', (c) => raw += c);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch { resolve([]); }
      });
    }).on('error', reject).on('timeout', () => reject(new Error('Java inventory timeout')));
  });
}

/** Mongo filter matching a device by any identifier the UI or other services use. */
const deviceFilter = (id) => ({ $or: [{ _id: id }, { id }, { serialNumber: id }, { deviceId: id }] });

/**
 * Ask the Java inventory service to delete a device. It removes the record and publishes the
 * DEVICE_DELETED tombstone that topology / KPI consumers use to drop derived state.
 * Best-effort: the gateway has already soft-deleted the device, so a failure here never
 * brings it back — it only means the downstream cleanup has to wait.
 */
function deleteInJava(id) {
  const invUrl = process.env.INVENTORY_SERVICE_URL || 'http://nms-inventory:8082';
  const url = new URL(`/api/v1/devices/${encodeURIComponent(id)}`, invUrl);
  return new Promise((resolve) => {
    const req = http.request(url.href, { method: 'DELETE', timeout: 8000 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}

/**
 * Identifiers (id / serial / deviceId) of every device an operator has deleted, from BOTH
 * stores. Devices can be listed from the Java inventory, the local collection or the IDU
 * inventory — each of them must hide what was deleted, or it reappears on refresh.
 */
async function getDeprovisionedKeys() {
  const keys = new Set();
  const add = (docs) => {
    for (const d of docs) for (const k of [d._id, d.id, d.serialNumber, d.deviceId]) if (k) keys.add(String(k));
  };
  const q = { isDeprovisioned: true };
  const proj = { projection: { _id: 1, id: 1, serialNumber: 1, deviceId: 1 } };
  try { add(await (await getCol()).find(q, proj).toArray()); } catch { /* store unavailable */ }
  try { add(await (await getInvCol()).find(q, proj).toArray()); } catch { /* store unavailable */ }
  return keys;
}

/** Stored SNMP credentials must never leave the gateway in device payloads. */
const SECRET_FIELDS = ['snmpCommunity', 'snmpAuthKey', 'snmpPrivKey', 'snmpPassword'];
function publicDevice(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const out = { ...doc };
  for (const k of SECRET_FIELDS) delete out[k];
  return out;
}

/** Normalise an IDU MongoDB doc to the same shape as Java inventory devices */
function normaliseIdu(doc) {
  return {
    id:                  doc.serialNumber || String(doc._id),
    deviceId:            doc.serialNumber || String(doc._id),
    serialNumber:        doc.serialNumber || String(doc._id),
    name:                doc.name || doc.serialNumber || String(doc._id),
    deviceType:          'IDU',
    model:               doc.model || 'IDU',
    status:              doc.status || 'UNKNOWN',
    ipAddress:           doc.ipAddress   || null,
    macAddress:          doc.macAddress  || null,
    latitude:            doc.latitude    || null,
    longitude:           doc.longitude   || null,
    firmwareVersion:     doc.firmwareVersion || null,
    manufacturer:        doc.manufacturer    || 'Senao',
    organizationId:      doc.organizationId  || null,
    tags:                doc.tags || [],
    uptimeSeconds:       doc.uptimeSeconds   || 0,
    createdAt:           doc.createdAt  || null,
    updatedAt:           doc.updatedAt  || null,
    // topology hierarchy fields — must be forwarded so the topology stub can wire correctly
    linkedCpeSerial:     doc.linkedCpeSerial     || null,
    connectedBtsSerial:  doc.connectedBtsSerial  || null,
  };
}

// ── GET /api/v1/devices — merge Java inventory + locally-provisioned devices ──
// Source priority (highest wins on serial-number deduplication):
//   1. Java inventory (BTS/CPE from production CRUD)
//   2. ubrnms.devices — written by POST /api/v1/devices and provision.stub.js
//   3. ubrnms_inventory.devices — IDU written by call-home / UBR board scripts
router.get('/', async (req, res, next) => {
  const { deviceType, genericDeviceType, limit = '100', page = '0', ...rest } = req.query || {};
  const typeUpper = (deviceType || '').toUpperCase();
  // genericDeviceType targets non-BTS/CPE/IDU devices stored in local MongoDB only

  try {
    // ── 1. Java inventory ─────────────────────────────────────────────────────
    // Skip Java entirely when caller filters by genericDeviceType (e.g. RADIO, SWITCH).
    // Java only knows BTS/CPE/IDU — its devices have deviceType=null for everything else,
    // so including them pollutes the filtered result with unrelated records.
    const javaQuery = { limit, page, ...(deviceType ? { deviceType } : {}), ...rest };
    let javaDevices = [];
    if (!genericDeviceType) {
      try {
        const raw = await fetchFromJava(javaQuery);
        javaDevices = Array.isArray(raw) ? raw : (raw.content || raw.data || raw.devices || []);
      } catch (err) {
        console.warn('[devices-stub] Java inventory fetch failed, returning MongoDB only:', err.message);
      }
    }

    // Hide anything an operator deleted, whichever store it is listed from.
    const deleted = await getDeprovisionedKeys();
    const isDeleted = (d) => [d._id, d.id, d.serialNumber, d.deviceId].some((k) => k && deleted.has(String(k)));
    javaDevices = javaDevices.filter((d) => !isDeleted(d));

    // Track serials already covered by Java to avoid duplicates.
    const javaSerials = new Set(javaDevices.map((d) => d.serialNumber).filter(Boolean));
    // Build a lookup of Java serial → device type (for type-aware dedup below).
    const javaTypeBySerial = new Map(
      javaDevices
        .filter((d) => d.serialNumber)
        .map((d) => [d.serialNumber, (d.deviceType || '').toUpperCase()])
    );

    // ── 2. Locally-provisioned (and admin-created) devices from ubrnms.devices ─
    let localDevices = [];
    try {
      const col   = await getCol();
      // Build query: prefer explicit deviceType, then genericDeviceType (for RADIO etc.)
      // Always exclude soft-deleted (deprovisioned) devices — these must not reappear in inventory.
      const baseQuery = { isDeprovisioned: { $ne: true } };
      const query = typeUpper
        ? { ...baseQuery, deviceType: { $regex: typeUpper, $options: 'i' } }
        : genericDeviceType
          ? { ...baseQuery, deviceType: { $regex: genericDeviceType, $options: 'i' } }
          : baseQuery;
      const docs  = await col.find(query).limit(parseInt(limit, 10) || 500).toArray();

      // Deduplicate within the local collection by ipAddress — keep the most recently
      // updated document per IP.  This is a safety net for cases where a device was
      // provisioned multiple times with different serial numbers (e.g. the admin
      // re-opened the provision modal before the "already provisioned" guard was active).
      const ipMap = new Map();
      for (const d of docs) {
        if (!d.ipAddress) {
          // Devices without an IP are kept as-is (admin-created manual entries).
          ipMap.set(d.serialNumber || String(d._id), d);
          continue;
        }
        const prev = ipMap.get(d.ipAddress);
        // Compare by updatedAt; fall back to createdAt if updatedAt is missing.
        const dTime   = new Date(d.updatedAt   || d.createdAt   || 0).getTime();
        const prevTime = prev ? new Date(prev.updatedAt || prev.createdAt || 0).getTime() : -1;
        if (!prev || dTime >= prevTime) {
          ipMap.set(d.ipAddress, d);
        }
      }
      const deduped = [...ipMap.values()];

      // Prefer local when it exists and has a DIFFERENT (more-specific) deviceType than
      // the Java entry with the same serial.  Java is authoritative only for its native
      // types (BTS / CPE / IDU).  For all other types (SWITCH, RADIO, WIRELESS_BACKHAUL,
      // etc.) the locally-provisioned record wins and the Java entry is suppressed.
      const JAVA_NATIVE_TYPES = new Set(['BTS', 'CPE', 'IDU']);
      const localWinsSerials = new Set();
      for (const d of deduped) {
        const sn = d.serialNumber;
        if (!sn || !javaSerials.has(sn)) continue;
        const localType = (d.deviceType || '').toUpperCase();
        const javaType  = javaTypeBySerial.get(sn) || '';
        // Local wins when the local type is non-native (e.g. SWITCH) or differs from Java.
        if (!JAVA_NATIVE_TYPES.has(localType) || localType !== javaType) {
          localWinsSerials.add(sn);
        }
      }
      // Remove from Java response the serials where local wins.
      if (localWinsSerials.size > 0) {
        javaDevices = javaDevices.filter((d) => !localWinsSerials.has(d.serialNumber));
        // Rebuild javaSerials to reflect removed entries.
        javaSerials.clear();
        javaDevices.forEach((d) => { if (d.serialNumber) javaSerials.add(d.serialNumber); });
      }

      // Only include devices NOT already present in Java response.
      localDevices = deduped.filter((d) => !javaSerials.has(d.serialNumber)).map(publicDevice);
    } catch (err) {
      console.warn('[devices-stub] Local MongoDB fetch failed:', err.message);
    }

    // ── 3. IDU devices from ubrnms_inventory ─────────────────────────────────
    // Only when caller has not applied a type filter that excludes IDU.
    // Skip entirely when genericDeviceType is set (IDU is a legacy type, not generic).
    let iduDevices = [];
    if (!genericDeviceType && (!typeUpper || typeUpper === 'IDU')) {
      try {
        const allSerials = new Set([
          ...javaSerials,
          ...localDevices.map((d) => d.serialNumber).filter(Boolean),
        ]);
        const col  = await getInvCol();
        const docs = await col.find({ deviceType: { $regex: 'IDU', $options: 'i' }, isDeprovisioned: { $ne: true } }).limit(500).toArray();
        iduDevices = docs.filter((d) => !allSerials.has(d.serialNumber) && !isDeleted(d)).map(normaliseIdu);
      } catch (err) {
        console.warn('[devices-stub] IDU MongoDB fetch failed:', err.message);
      }
    }

    // REQ-04: every device carries normalised {key,value} tags, taggingIncomplete and activationStatus.
    const level = await tagLib.getEnforcementLevel();
    let merged = [...javaDevices, ...localDevices, ...iduDevices].map((d) => tagLib.decorate(d, level));
    if (rest.taggingIncomplete === 'true' || rest.taggingIncomplete === 'false') {
      const want = rest.taggingIncomplete === 'true';
      merged = merged.filter((d) => d.taggingIncomplete === want);
    }
    return res.json(merged);
  } catch (err) {
    console.error('[devices-stub] GET /devices error:', err.message);
    // Fall through to Java proxy on unexpected error
    next();
  }
});

// ── GET /api/v1/devices/:id — one device, with REQ-04 tagging state (unknown ids fall through to the Java proxy) ──
router.get('/:id', async (req, res, next) => {
  try {
    const doc = await (await getCol()).findOne({ ...deviceFilter(req.params.id), isDeprovisioned: { $ne: true } });
    if (!doc) return next();
    res.json(tagLib.decorate(publicDevice(doc), await tagLib.getEnforcementLevel()));
  } catch { next(); }
});

// ── POST /api/v1/devices — Create a new device ───────────────────────────────
router.post('/', async (req, res) => {
  try {
    const col = await getCol();
    const body = req.body || {};

    if (!body.serialNumber) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'serialNumber is required' });
    }
    if (!body.deviceType) {
      return res.status(400).json({ code: 'VALIDATION_ERROR', message: 'deviceType is required' });
    }

    // Enforce model derivation — built-in types map to specific hardware models.
    // Unknown types (e.g. RADIO, EOC640) use caller-supplied model or deviceType as fallback.
    const TYPE_MODEL = { BTS: 'A60', CPE: 'A61', IDU: 'IDU' };
    const model = TYPE_MODEL[body.deviceType] || body.model || body.deviceType;

    const now = new Date();
    const doc = {
      _id:             body.serialNumber,   // use serial as natural key
      id:              body.serialNumber,
      deviceId:        body.serialNumber,
      serialNumber:    body.serialNumber,
      name:            body.name || body.deviceName || body.serialNumber,
      deviceType:      body.deviceType,
      model,
      status:          body.status || 'PROVISIONING',
      ipAddress:       body.ipAddress  || null,
      macAddress:      body.macAddress || null,
      latitude:        body.latitude   || null,
      longitude:       body.longitude  || null,
      firmwareVersion: body.firmwareVersion || null,
      manufacturer:    body.manufacturer    || 'Senao',
      organizationId:  body.organizationId  || null,
      networkId:       body.networkId       || null,
      tags:            body.tags || [],
      channel:         body.channel || null,
      channelBandwidth: body.channelBandwidth || null,
      uptimeSeconds:   0,
      createdAt:       now,
      updatedAt:       now,
      createdBy:       req.user?.username || 'admin',
    };

    // Upsert by serialNumber to avoid duplicate key errors
    await col.replaceOne({ _id: doc._id }, doc, { upsert: true });

    console.log(`[devices-stub] Created device: ${doc.serialNumber} (${doc.deviceType}/${doc.model})`);
    res.status(201).json(doc);
  } catch (e) {
    console.error('[devices-stub] POST /devices error:', e.message);
    res.status(500).json({ code: 'DB_ERROR', message: e.message });
  }
});

// ── PUT /api/v1/devices/:id — Update a device ────────────────────────────────
router.put('/:id', async (req, res) => {
  try {
    const col    = await getCol();
    const id     = req.params.id;
    const prior  = await col.findOne({ $or: [{ _id: id }, { id }, { serialNumber: id }, { deviceId: id }] });
    const updates = { ...req.body, updatedAt: new Date() };
    delete updates._id;
    delete updates.id;

    // A position typed in or picked on the map is recorded as such. The device's own GPS reading
    // (live poll) replaces it as soon as the device publishes one.
    if (prior && !req.body.locationSource) {
      const moved = (k) => updates[k] != null && Number(updates[k]) !== Number(prior[k]);
      if (moved('latitude') || moved('longitude')) updates.locationSource = 'manual';
    }

    // When the user explicitly sets deviceType, keep genericDeviceType in sync so
    // dashboards (which read genericDeviceType first) reflect the change immediately.
    if (updates.deviceType) {
      updates.genericDeviceType = updates.deviceType;
    }

    // ── DT-09 / DT-10: detect device type change, resolve new combination ─────
    const newType = updates.deviceType || updates.genericDeviceType;
    const oldType = prior?.deviceType || prior?.genericDeviceType;
    if (newType && prior && newType !== oldType) {
      const combo = await resolveCombination(updates.model || prior.model, newType);
      if (combo) {
        updates.deviceTypeCombinationId = combo._id;
        updates.deviceTypeModel         = combo.model;
        updates.deviceTypeRole          = combo.role;
        if (combo.productDefinitionId && !updates.productDefinitionId) {
          updates.productDefinitionId   = combo.productDefinitionId;
        }
        if (combo.nodeViewDescriptorId && !updates.nodeViewDescriptorId) {
          updates.nodeViewDescriptorId  = combo.nodeViewDescriptorId;
        }
      }
      // DT-10: audit log
      await writeAuditEntry({
        serialNumber: prior.serialNumber || id,
        oldType,
        oldModel:  prior.deviceTypeModel  || prior.model || null,
        oldRole:   prior.deviceTypeRole   || oldType     || null,
        newType,
        newModel:  updates.model           || prior.model || null,
        newRole:   newType,
        combinationId: updates.deviceTypeCombinationId || null,
        changedBy: req.user?.userId || 'admin',
        reason:    'Device type updated via inventory form',
      }).catch(() => {});
      // DT-08: status history
      await appendStatusHistory(col, id, 'Re-provisioning',
        `Device type changed from ${oldType} to ${newType}`,
        req.user?.userId || 'admin').catch(() => {});
    }

    const result = await col.findOneAndUpdate(
      { $or: [{ _id: id }, { id }, { serialNumber: id }, { deviceId: id }] },
      { $set: updates },
      { returnDocument: 'after' }
    );

    if (!result) return res.status(404).json({ code: 'NOT_FOUND', message: `Device '${id}' not found` });

    // If type changed, finalize status back to Provisioned
    if (newType && prior && newType !== oldType) {
      await appendStatusHistory(col, id, 'Provisioned',
        `Re-provisioned with type ${newType}`,
        req.user?.userId || 'admin').catch(() => {});
    }

    res.json(publicDevice(result));
  } catch (e) {
    console.error('[devices-stub] PUT /devices error:', e.message);
    res.status(500).json({ code: 'DB_ERROR', message: e.message });
  }
});

// ── DELETE /api/v1/devices/:id ────────────────────────────────────────────────
// Soft-delete: marks the device as DEPROVISIONED rather than only removing it, so re-discovery
// cannot silently resurrect a device the operator intentionally removed.
//
// A device can live in more than one store — the local collection (ubrnms.devices) and the
// inventory store (ubrnms_inventory.devices: IDU devices and the BTS/CPE the Java inventory
// service owns). EVERY store that holds it is marked, otherwise the copy that was missed is
// listed again on the next refresh. The Java inventory service is then asked to delete its
// record too, which also publishes the DEVICE_DELETED tombstone for topology / KPI cleanup.
router.delete('/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const filter = deviceFilter(id);
    const now = new Date();
    const stamp = { status: 'DEPROVISIONED', isDeprovisioned: true, deprovisionedAt: now, updatedAt: now };

    const col = await getCol();
    const local = await col.updateMany(filter, { $set: stamp });

    let inventoryIds = [];
    try {
      const inv = await getInvCol();
      const docs = await inv.find(filter, { projection: { _id: 1 } }).toArray();
      inventoryIds = docs.map((d) => String(d._id));
      if (inventoryIds.length) await inv.updateMany(filter, { $set: stamp });
    } catch (err) {
      console.warn('[devices-stub] inventory store unavailable during delete:', err.message);
    }

    if (local.matchedCount === 0 && inventoryIds.length === 0) {
      return res.status(404).json({ code: 'NOT_FOUND', message: `Device '${id}' not found` });
    }

    // Cascade through the Java inventory service (tombstone for topology / KPI). Best-effort.
    for (const invId of inventoryIds) {
      const ok = await deleteInJava(invId);
      if (!ok) console.warn(`[devices-stub] Java inventory delete failed for '${invId}' — device stays hidden by the soft-delete flag`);
    }

    // Bust the topology cache so deprovisioned devices disappear immediately from the map.
    bustTopologyCache();
    res.status(204).send();
  } catch (e) {
    console.error('[devices-stub] DELETE /devices error:', e.message);
    res.status(500).json({ code: 'DB_ERROR', message: e.message });
  }
});

// ── PUT /api/v1/devices/:id/tags ─────────────────────────────────────────────
router.put('/:id/tags', async (req, res) => {
  try {
    const id = req.params.id;
    const body = req.body;
    const tags = tagLib.normalizeTags(Array.isArray(body) ? body : (body && body.tags) || []);
    const level = await tagLib.getEnforcementLevel();
    const col = await getCol();
    const result = await col.findOneAndUpdate(
      { $or: [{ _id: id }, { id }, { serialNumber: id }, { deviceId: id }] },
      { $set: { tags, taggingIncomplete: !tagLib.hasLocationTag(tags), updatedAt: new Date() } },
      { returnDocument: 'after' }
    );
    const doc = result && (result.value !== undefined ? result.value : result);
    if (doc) return res.json(tagLib.decorate(publicDevice(doc), level));
    // Not a locally-provisioned device: it lives in the Java inventory service.
    const java = await putTagsInJava(id, tags);
    if (java) return res.json(tagLib.decorate(publicDevice(java), level));
    return res.status(404).json({ code: 'NOT_FOUND', message: `Device '${id}' not found` });
  } catch (e) {
    res.status(500).json({ code: 'DB_ERROR', message: e.message });
  }
});

// ── GET /api/v1/devices/:id/tag-suggestions — GPS-derived location tags (REQ-04) ──
router.get('/:id/tag-suggestions', async (req, res) => {
  try {
    const id = req.params.id;
    const doc = await (await getCol()).findOne(deviceFilter(id));
    if (!doc) return res.status(404).json({ code: 'NOT_FOUND', message: `Device '${id}' not found` });
    const lat = parseFloat(doc.latitude); const lng = parseFloat(doc.longitude);
    const hasGps = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
    const suggestions = hasGps ? await tagLib.suggestLocationTags(lat, lng) : [];
    res.json({ hasGps, enabled: tagLib.geocodeEnabled(), suggestions });
  } catch (e) {
    res.status(500).json({ code: 'DB_ERROR', message: e.message });
  }
});

/** PUT the tag list to the Java inventory service (it expects a bare array). Resolves the updated device or null. */
function putTagsInJava(id, tags) {
  const invUrl = process.env.INVENTORY_SERVICE_URL || 'http://nms-inventory:8082';
  const url = new URL(`/api/v1/devices/${encodeURIComponent(id)}/tags`, invUrl);
  const payload = JSON.stringify(tags);
  return new Promise((resolve) => {
    const r = http.request(url.href, { method: 'PUT', timeout: 8000, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, (resp) => {
      let raw = '';
      resp.on('data', (c) => { raw += c; });
      resp.on('end', () => { if (resp.statusCode >= 200 && resp.statusCode < 300) { try { resolve(JSON.parse(raw)); } catch { resolve(null); } } else resolve(null); });
    });
    r.on('error', () => resolve(null));
    r.on('timeout', () => { r.destroy(); resolve(null); });
    r.end(payload);
  });
}

// Shared with the topology view so deleted devices are hidden there too.
router.getDeprovisionedKeys = getDeprovisionedKeys;

module.exports = router;
