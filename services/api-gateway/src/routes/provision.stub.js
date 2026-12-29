'use strict';

/**
 * Provision stub — intercepts POST /api/v1/discovery/runs/:runId/provision
 * before the discovery-service proxy.
 *
 * Why here and not in the discovery-service?
 * In dev, the discovery-service would need to call the Java inventory-service
 * to create devices, but that service is Kafka-dependent and often unavailable.
 * The API gateway already has MongoDB access (same store as devices.stub.js) and
 * can write provisioned devices directly so they appear in inventory and topology
 * without needing the full Java stack.
 *
 * In production, the discovery-service provision endpoint talks directly to the
 * Java inventory-service over the internal Docker network and bypasses this stub.
 */

const mongoose      = require('mongoose');
const topologyStub  = require('./topology.stub');
const live          = require('../live/liveParameters');
const deviceFacts   = require('../live/deviceFacts');
const runStore      = require('../live/discoveryRunStore');
const { writeAuditEntry, appendStatusHistory, resolveCombination } = require('./deviceTypeCombinations.stub');
const { canonicalOid } = require('../live/oidAliases');

const MONGO_URI      = process.env.MONGO_URI || process.env.MONGO_URL || 'mongodb://mongo:27017/ubrnms';
const PRODUCTDEF_URI = (process.env.MONGO_URI || process.env.MONGO_URL || 'mongodb://mongo:27017/ubrnms')
                          .replace(/\/[^/?]+(\?|$)/, '/ubrnms_productdef$1');
const COLLECTION = 'devices';

let _col        = null;
let _fregCol    = null;
let _fregConn   = null;

async function getDevicesCol() {
  if (_col) return _col;
  // Prefer the existing mongoose connection used by the gateway (avoids duplicate connections).
  if (mongoose.connection.readyState === 1) {
    _col = mongoose.connection.db.collection(COLLECTION);
    return _col;
  }
  const conn = await mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 5000 }).asPromise();
  _col = conn.db.collection(COLLECTION);
  return _col;
}

/** Returns the fingerprint_registry_entries collection from ubrnms_productdef. */
async function getFingerprintCol() {
  if (_fregCol) return _fregCol;
  if (!_fregConn) {
    _fregConn = await mongoose.createConnection(PRODUCTDEF_URI, { serverSelectionTimeoutMS: 5000 }).asPromise();
  }
  _fregCol = _fregConn.db.collection('fingerprint_registry_entries');
  return _fregCol;
}

/**
 * Given a sysDescr string, query the BANNER fingerprint registry to find a
 * matching product definition.  Returns { vendor, model, productDefinitionId }
 * or null when no fingerprint matches.
 */
async function resolveBannerFingerprint(sysDescr) {
  if (!sysDescr) return null;
  try {
    const col     = await getFingerprintCol();
    const banners = await col.find({ fingerprintType: 'BANNER' }).toArray();
    for (const entry of banners) {
      try {
        if (new RegExp(entry.fingerprintValue, 'i').test(sysDescr)) {
          return {
            vendor:              entry.vendor,
            model:               entry.model,
            productDefinitionId: entry.productDefinitionId,
          };
        }
      } catch {
        // Invalid regex in registry — skip
      }
    }
  } catch (err) {
    console.warn('[provision-stub] Fingerprint registry lookup failed:', err.message);
  }
  return null;
}

/**
 * Resolves a device against the same sources discovery classifies with, so a
 * type discovery reported (e.g. RADIO for an EOC device) is also accepted here:
 *   1. BANNER entries in the gateway's MongoDB registry (sysDescr regex)
 *   2. The product-definition service registry — SNMP OID prefix on sysObjectID,
 *      or sysDescr pattern (this is where uploaded definitions actually live)
 *   3. The gateway's built-in vendor OID map (classifyByOid's legacy layer)
 * Returns { vendor, model, productDefinitionId, paradigm } or null.
 */
async function resolveFingerprint(sysDescr, sysObjectID) {
  const banner = await resolveBannerFingerprint(sysDescr);
  if (banner) return { ...banner, paradigm: 'BANNER' };

  // canonical enterprise root: a unit on newer firmware (re-rooted tree) resolves like older ones
  const oid  = (canonicalOid(sysObjectID) || '').replace(/^\./, '');
  const pick = (e, paradigm) => ({
    vendor: e.vendor, model: e.model, productDefinitionId: e.productDefinitionId, paradigm,
  });
  try {
    // Lazy require: discovery.stub requires this module at load time.
    const { fetchAllFingerprintsFromPDService, classifyByOid } = require('./discovery.stub');
    const entries = await fetchAllFingerprintsFromPDService();
    for (const e of entries) {
      const entryOid = (e.sysObjectId || '').replace(/^\./, '');
      if (e.fingerprintType === 'SNMP_OID' && oid && entryOid &&
          (oid === entryOid || oid.startsWith(entryOid + '.'))) {
        return pick(e, 'SNMP');
      }
    }
    if (sysDescr) {
      for (const e of entries) {
        if (e.fingerprintType !== 'BANNER' || !e.fingerprintValue) continue;
        try {
          if (new RegExp(e.fingerprintValue, 'i').test(sysDescr)) return pick(e, 'BANNER');
        } catch { /* invalid regex in registry — skip */ }
      }
    }
    if (oid) {
      const c = await classifyByOid(oid);
      if (c && c.productDefinitionId) return pick(c, 'SNMP');
    }
  } catch (err) {
    console.warn('[provision-stub] Registry lookup failed:', err.message);
  }
  return null;
}

// Eagerly connect so the first provision request isn't slow.
getDevicesCol().catch((err) =>
  console.error('[provision-stub] MongoDB connect failed:', err.message),
);

/**
 * SNMP credential for live parameter reads. Discovery stores the community it used on the
 * device record at the same IP; a credentialId on the host (saved credential) is honoured too.
 * A community supplied directly in the request body is intentionally not accepted.
 */
async function resolveSnmpCredential(col, host, ip, priv) {
  const port = parseInt(host.snmpPort || host.port, 10) || 161;
  // The discovery record at this IP also carries the inventory facts discovery collected.
  const projection = { snmpCommunity: 1, snmpPort: 1, registeredAt: 1, createdAt: 1 };
  for (const k of deviceFacts.INVENTORY_FIELDS) projection[k] = 1;
  const prior = await col.findOne({ ipAddress: ip, snmpCommunity: { $nin: [null, ''] } }, { projection });
  // The credential the discovery run just used successfully — held server-side for this run only —
  // is the freshest; it wins over whatever an older record at this IP carries.
  if (priv && priv.community) return { community: priv.community, port: priv.port || port, prior, webCredentials: priv.webCredentials || null };
  if (prior) return { community: prior.snmpCommunity, port: prior.snmpPort || port, prior };
  if (host.credentialId) {
    try {
      const cred = await mongoose.connection.db.collection('snmp_credentials')
        .findOne({ _id: new mongoose.Types.ObjectId(host.credentialId) });
      if (cred && cred.community) return { community: cred.community, port, prior: null };
    } catch { /* invalid id / missing collection */ }
  }
  return { community: null, port, prior: null };
}

/** Map discovery device type → hardware model string (mirrors devices.stub.js). */
const TYPE_MODEL = { BTS: 'A60', CPE: 'A61', IDU: 'IDU' };

/** Device types that are always valid without a fingerprint registry match. */
// All device types that the Provision Device modal lets an operator select.
// These are provisionable without a product-definition fingerprint match.
// BTS/CPE/IDU are UBR call-home paradigm; the rest are SNMP-discovered generic types.
// WIRELESS_BACKHAUL is the genericDeviceType for EOC640 and similar P2MP backhaul radios.
const BUILTIN_TYPES = new Set([
  'BTS', 'CPE', 'IDU',           // UBR call-home
  'RADIO',                        // Generic SNMP radio (Ubiquiti AirMax, etc.)
  'WIRELESS_BACKHAUL',            // EOC640, P2MP backhaul units
  'SWITCH',                       // L2/L3 network switch
  'ROUTER',                       // IP router
  'GATEWAY',                      // Edge gateway
  'FIREWALL',                     // Firewall / UTM
  'AP',                           // Wi-Fi access point
  'OLT',                          // Optical line terminal
  'ONU',                          // Optical network unit
  'UNKNOWN',                      // Fallback — never block explicit admin provision
]);

/**
 * Join a CPE to the BTS it pairs with. Both must already be ACTIVE inventory records (matched by
 * IP); returns true when the link was written. Used by discovery for already-managed devices and
 * by provisioning for the second device of a pair.
 */
async function linkCpeToBts(col, cpeIp, btsIp) {
  if (!cpeIp || !btsIp) return false;
  const active = { isDeprovisioned: { $ne: true } };
  const bts = await col.findOne({ ipAddress: btsIp, ...active });
  const cpe = await col.findOne({ ipAddress: cpeIp, ...active });
  if (!bts || !cpe) return false;
  await col.updateOne({ _id: cpe._id }, { $set: { connectedBtsSerial: bts.serialNumber || String(bts._id), updatedAt: new Date() } });
  return true;
}

/**
 * BTS↔CPE pairing found by the discovery run is applied as each device is provisioned: a CPE
 * links to its BTS once the BTS is in the inventory, and a BTS links the run's CPEs that are.
 */
async function applyBtsCpeLinks(col, doc, ctx) {
  try {
    const priv = ctx && ctx.priv;
    if (doc.deviceType === 'CPE' && priv && priv.pairedBtsIp) {
      await linkCpeToBts(col, doc.ipAddress, priv.pairedBtsIp);
    }
    if (doc.deviceType === 'BTS' && ctx && ctx.runId) {
      for (const [cpeIp, p] of runStore.entries(ctx.runId)) {
        if (p.pairedBtsIp === doc.ipAddress) await linkCpeToBts(col, cpeIp, doc.ipAddress);
      }
    }
  } catch (err) {
    console.warn(`[provision-stub] BTS/CPE link failed for ${doc.serialNumber}:`, err.message);
  }
}

/**
 * Writes a single ProvisionHost to MongoDB and returns the result object.
 * Upserts by serialNumber so re-provisioning the same device is idempotent.
 *
 * @param {object} host  One element from req.body.hosts
 * @param {object} col   Mongoose Collection handle
 * @param {{ runId?: string, priv?: object }} ctx  discovery-run data kept server-side (credential, facts, pairing)
 * @returns {{ ip, deviceId, serialNumber, status, error? }}
 */
async function provisionOne(host, col, ctx = {}) {
  let {
    ip, deviceType, genericDeviceType, serialNumber, macAddress,
    networkId, vendor, model, sysName, sysLocation,
    sysObjectID, sysDescr, latitude, longitude,
    deviceRoleSource, locationSource,
    productDefinitionId: hostDefinitionId,
    templateOverrideId,
  } = host;

  if (!ip || !serialNumber || !deviceType) {
    return { ip, deviceId: '', serialNumber, status: 'failed', error: 'ip, serialNumber, and deviceType are required' };
  }

  // ── Banner fingerprint lookup ──────────────────────────────────────────────
  // For non-built-in device types (e.g. RADIO, EOC640, BACKHAUL) we check
  // the fingerprint registry. If sysDescr matches a BANNER fingerprint we
  // accept the device and use the registry's vendor/model metadata.
  // Built-in types (BTS/CPE/IDU) bypass the registry check.
  let fingerprintMeta = null;
  if (!BUILTIN_TYPES.has(deviceType)) {
    fingerprintMeta = await resolveFingerprint(sysDescr, sysObjectID);
    if (!fingerprintMeta) {
      // Unknown type AND no fingerprint match — reject gracefully
      return {
        ip, deviceId: serialNumber, serialNumber, status: 'failed',
        error: `Unknown deviceType '${deviceType}' with no matching fingerprint registry entry. ` +
               `Upload and activate a product definition with a sysObjectId matching '${sysObjectID || '(none)'}' ` +
               `or a sysDescrPattern matching '${sysDescr || '(none)'}'.`,
      };
    }
    console.log(`[provision-stub] Resolved ${serialNumber} (${fingerprintMeta.paradigm}: oid '${sysObjectID}', sysDescr '${sysDescr}') → productDef '${fingerprintMeta.productDefinitionId}' model '${fingerprintMeta.model}'`);
  }

  try {
    const now = new Date();

    // Prefer fingerprint registry model over caller-supplied model for banner-matched devices
    // Discovery reports "Not Available" when it could not identify vendor/model.
    const known = (v) => (v && v !== 'Not Available' ? v : null);
    const resolvedVendor = fingerprintMeta?.vendor || known(vendor) || 'Unknown';
    const resolvedModel  = fingerprintMeta?.model  || known(model) || TYPE_MODEL[deviceType] || deviceType;
    const deviceName     = sysName || `${resolvedModel}-${ip.replace(/\./g, '-')}`;
    // Discovery paradigm: SNMP for OID-matched, BANNER for pattern-matched
    const paradigm       = fingerprintMeta ? fingerprintMeta.paradigm : 'SNMP';

    // Link the device to the ACTIVE product definition (drives the Node View) and keep the SNMP
    // credential discovery used, so live values can be read from the device afterwards.
    const priv = ctx.priv || null;   // what the discovery run learned about this host (server-side only)
    let productDefinitionId = await live.resolveDefinitionId(
      [templateOverrideId, fingerprintMeta?.productDefinitionId, hostDefinitionId, priv && priv.productDefinitionId], resolvedVendor,
    );
    if (!productDefinitionId) {
      // Nothing supplied a definition (e.g. a host from a subnet scan, whose request carries none, and a
      // built-in BTS/CPE type skips the registry lookup above). Ask the registry about the device's OWN
      // evidence so it is linked — and polled — at provision time, not only once someone opens its Node View.
      const byEvidence = fingerprintMeta || await resolveFingerprint(sysDescr, sysObjectID);
      if (byEvidence && byEvidence.productDefinitionId) {
        productDefinitionId = await live.resolveDefinitionId([byEvidence.productDefinitionId], resolvedVendor);
      }
    }
    const snmp = await resolveSnmpCredential(col, host, ip, priv);
    // Inventory facts collected at discovery (MAC, firmware, interfaces, …); a MAC sent by the
    // caller wins over the carried-over one.
    const carried = {};
    const factSource = (priv && priv.inventory) || snmp.prior || {};
    for (const k of deviceFacts.INVENTORY_FIELDS) {
      const v = factSource[k];
      if (v !== undefined && v !== null) carried[k] = v;
    }

    const doc = {
      _id:              serialNumber,
      id:               serialNumber,
      deviceId:         serialNumber,
      serialNumber,
      name:             deviceName,
      deviceName,
      deviceType,
      genericDeviceType: genericDeviceType || deviceType,
      model:            resolvedModel,
      productDefinitionId: productDefinitionId || null,
      ...(snmp.community ? { snmpPort: snmp.port, snmpCommunity: snmp.community } : {}),
      ...(snmp.webCredentials ? { webCredentials: snmp.webCredentials } : {}),
      // Provisioned via discovery → ONLINE immediately for admin-initiated provision.
      status:           'ONLINE',
      ipAddress:        ip,
      macAddress:       macAddress || null,
      latitude:         (latitude != null && !isNaN(latitude)) ? parseFloat(latitude) : null,
      longitude:        (longitude != null && !isNaN(longitude)) ? parseFloat(longitude) : null,
      networkId:        networkId || deviceFacts.networkIdFor(ip) || null,
      manufacturer:     resolvedVendor,
      sysName:          sysName   || null,
      sysLocation:      sysLocation || null,
      sysObjectID:      sysObjectID || null,
      sysDescr:         sysDescr  || null,
      deviceRoleSource: deviceRoleSource || null,
      locationSource:   locationSource   || null,
      // Discovery metadata so inventory UI can surface how it was found.
      discoveryParadigm: paradigm,
      // REQ-04: a freshly provisioned device has no location tag yet -> taggingIncomplete until one is added.
      tags:             [{ key: 'source', value: paradigm.toLowerCase() + '-discovered' }],
      taggingIncomplete: true,
      uptimeSeconds:    0,
      ...carried,
      ...(macAddress ? { macAddress } : {}),
      lastSeenAt:       now,
      registeredAt:     snmp.prior?.registeredAt || snmp.prior?.createdAt || now,
      createdAt:        now,
      updatedAt:        now,
    };

    // ── Physical-device identity (no duplicates) ──────────────────────────────
    // The serial number the device itself reports is its true identity. The admin-chosen serial
    // is only a label (it defaults to one derived from the hostname), so the same unit can show
    // up under another IP or label — and two different units can share a hostname.
    const deviceSerial = doc.reportedSerialNumber || null;
    if (deviceSerial) {
      // Same unit already in inventory under another record → update THAT record, never add a second.
      const sameUnit = (await col.find({
        reportedSerialNumber: deviceSerial, isDeprovisioned: { $ne: true }, _id: { $ne: doc._id },
      }).toArray()).sort((a, b) => (b.ipAddress === ip) - (a.ipAddress === ip)
        || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
      if (sameUnit) {
        const keepId = String(sameUnit._id);
        const merged = {
          ...doc,
          _id: keepId, id: keepId, deviceId: keepId,
          serialNumber: sameUnit.serialNumber || keepId,
          createdAt: sameUnit.createdAt || doc.createdAt,
          registeredAt: sameUnit.registeredAt || sameUnit.createdAt || doc.registeredAt,
          ...(sameUnit.connectedBtsSerial ? { connectedBtsSerial: sameUnit.connectedBtsSerial } : {}),
        };
        await col.replaceOne({ _id: keepId }, merged, { upsert: true });
        console.log(`[provision-stub] ${ip} is the same unit (serial ${deviceSerial}) as '${keepId}' — updated that record instead of adding '${doc._id}'`);
        await live.resetStaleLiveState(merged).catch(() => {});
        if (productDefinitionId) live.refreshDevice(merged).catch(() => {});
        await applyBtsCpeLinks(col, merged, ctx);
        return { ip, deviceId: keepId, serialNumber: merged.serialNumber, status: 'provisioned', merged: true };
      }
      // The chosen record key belongs to a DIFFERENT unit. Labels/hostnames may repeat across units
      // (e.g. two radios both named 'EOC655'), but the record key is the Mongo _id and must stay
      // unique — never overwrite the other unit. Re-key this one from its own reported serial
      // (stable, so re-provisioning finds it again through the same-unit lookup above).
      const holder = await col.findOne({ _id: doc._id, isDeprovisioned: { $ne: true } });
      if (holder && holder.reportedSerialNumber && holder.reportedSerialNumber !== deviceSerial) {
        const rekeyed = `${serialNumber}-${deviceSerial}`;
        const clash = await col.findOne({ _id: rekeyed, isDeprovisioned: { $ne: true } });
        if (clash && clash.reportedSerialNumber !== deviceSerial) {
          return {
            ip, deviceId: '', serialNumber, status: 'failed',
            error: `Record key '${serialNumber}' is used by a different device (${holder.ipAddress || 'unknown IP'}, ` +
                   `device serial ${holder.reportedSerialNumber}) and '${rekeyed}' is taken too. Enter a unique serial number.`,
          };
        }
        console.log(`[provision-stub] ${ip}: record key '${serialNumber}' belongs to ${holder.ipAddress || 'another device'} ` +
                    `(device serial ${holder.reportedSerialNumber}) — provisioning this unit (${deviceSerial}) as '${rekeyed}'`);
        serialNumber = rekeyed;
        doc._id = doc.id = doc.deviceId = doc.serialNumber = rekeyed;
      }
    }

    // ── IP + hostname uniqueness (spec requirement) ────────────────────────
    // Only one ACTIVE (non-deprovisioned) provisioned record may exist for a
    // given IP+hostname pair.
    //
    // Deprovisioned records are treated as soft-deleted — they must NEVER block
    // a fresh provision of the same or a replacement device at the same IP.
    // This prevents the "previously deprovisioned" 422 loop in the UI.
    //
    // Decision matrix for existing record at same IP (different serial):
    //   • isDeprovisioned=true            → clean it up, allow new provision
    //   • active + same hostname          → reject (duplicate), user must deprovision
    //   • active + different hostname     → clean up stale record (device replaced)
    const existingForIp = await col.findOne({ ipAddress: ip, _id: { $ne: serialNumber } });
    if (existingForIp) {
      if (existingForIp.isDeprovisioned === true) {
        // Deprovisioned record — always safe to overwrite; clean it up first.
        await col.deleteMany({ ipAddress: ip, isDeprovisioned: true, _id: { $ne: serialNumber } });
        console.log(`[provision-stub] Cleared deprovisioned record for IP ${ip} — allowing re-provision`);
      } else {
        const existingHostname = existingForIp.sysName || existingForIp.name || '';
        const incomingHostname = deviceName;
        if (existingHostname === incomingHostname) {
          // Same IP + same hostname + active → idempotent: return the existing device as success.
          // The admin already has this device provisioned — no need to re-provision.
          console.log(`[provision-stub] ${ip} already provisioned as '${existingForIp._id}' — returning existing device (idempotent)`);
          return {
            ip,
            deviceId: String(existingForIp._id),
            serialNumber: String(existingForIp._id),
            status: 'provisioned',
          };
        } else {
          // Different hostname → stale active record (device was replaced); clean up.
          const removed = await col.deleteMany({ ipAddress: ip, _id: { $ne: serialNumber } });
          if (removed.deletedCount > 0) {
            console.log(`[provision-stub] Cleaned up ${removed.deletedCount} stale entries for IP ${ip} (hostname changed)`);
          }
        }
      }
    }
    // Also clear isDeprovisioned on the target serial itself if it exists.
    const existingForSerial = await col.findOne({ _id: serialNumber });
    if (existingForSerial?.isDeprovisioned === true) {
      console.log(`[provision-stub] Serial ${serialNumber} was deprovisioned — clearing flag`);
    }

    // ── Resolve device type combination (DT-02) ──────────────────────────────
    const combo = await resolveCombination(resolvedModel, deviceType || genericDeviceType);
    if (combo) {
      doc.deviceTypeCombinationId   = combo._id;
      doc.deviceTypeModel           = combo.model;
      doc.deviceTypeRole            = combo.role;
      if (!productDefinitionId && combo.productDefinitionId) {
        productDefinitionId = combo.productDefinitionId;
        doc.productDefinitionId     = productDefinitionId;
      }
      if (!doc.nodeViewDescriptorId && combo.nodeViewDescriptorId) {
        doc.nodeViewDescriptorId    = combo.nodeViewDescriptorId;
      }
    }

    // ── Status history — DT-08 ────────────────────────────────────────────────
    const isReprovision = !!(await col.findOne({ _id: doc._id }));
    const provStatus    = isReprovision ? 'Re-provisioning' : 'Type assigned';
    doc.statusHistory   = [
      { status: 'Discovered',   reason: 'Device found by SNMP discovery',                 changedBy: 'system',  timestamp: doc.createdAt },
      { status: provStatus,     reason: `Model: ${resolvedModel}, Role: ${deviceType}`,    changedBy: ctx.actorId || 'system', timestamp: new Date() },
      { status: 'Provisioning', reason: 'Configuration being applied',                     changedBy: 'system',  timestamp: new Date() },
    ];

    // Upsert by serialNumber (_id) — idempotent for re-provisioning the same serial.
    await col.replaceOne({ _id: doc._id }, doc, { upsert: true });
    console.log(`[provision-stub] Provisioned ${serialNumber} (${deviceType}) @ ${ip} productDef=${productDefinitionId || 'none'} combo=${combo ? combo.model + '/' + combo.role : 'none'}`);

    // First live read straight away (fire-and-forget) so the Node View has data when opened.
    // A poll outcome left by an earlier record with this id (e.g. UNREACHABLE from its old
    // address) must not be shown as this device's state while that first read runs.
    await live.resetStaleLiveState(doc).catch(() => {});
    if (productDefinitionId) live.refreshDevice(doc).catch(() => {});

    // ── Finalize status to Provisioned + audit log entry (DT-08, DT-10) ──────
    await appendStatusHistory(col, serialNumber, 'Provisioned', 'Device configuration applied successfully', ctx.actorId || 'system').catch(() => {});
    const prevDoc = await col.findOne({ _id: serialNumber });
    if (prevDoc?.deviceType && prevDoc.deviceType !== deviceType) {
      // Type changed — write audit entry
      await writeAuditEntry({
        serialNumber,
        oldType:   prevDoc.deviceType,
        oldModel:  prevDoc.deviceTypeModel || null,
        oldRole:   prevDoc.deviceTypeRole  || null,
        newType:   deviceType,
        newModel:  resolvedModel,
        newRole:   deviceType,
        combinationId: doc.deviceTypeCombinationId || null,
        changedBy: ctx.actorId || 'system',
        reason:    'Re-provisioned via discovery',
      }).catch(() => {});
    } else if (!prevDoc) {
      // First provision — log as initial assignment
      await writeAuditEntry({
        serialNumber,
        oldType:   null,
        oldModel:  null,
        oldRole:   null,
        newType:   deviceType,
        newModel:  resolvedModel,
        newRole:   deviceType,
        combinationId: doc.deviceTypeCombinationId || null,
        changedBy: ctx.actorId || 'system',
        reason:    'Initial provision',
      }).catch(() => {});
    }

    await applyBtsCpeLinks(col, doc, ctx);

    return { ip, deviceId: serialNumber, serialNumber, status: 'provisioned' };
  } catch (err) {
    console.error(`[provision-stub] Failed to provision ${ip}:`, err.message);
    return { ip, deviceId: '', serialNumber, status: 'failed', error: err.message };
  }
}

/**
 * Factory that returns a middleware handler — accepts the gateway config object
 * so it can be extended later (e.g. to forward to Java inventory in production).
 *
 * @param {object} _config  Gateway config (unused for now, reserved for forward-compat)
 * @returns Express request handler
 */
function createProvisionHandler(_config) {
  return async function provisionHandler(req, res) {
    const { runId } = req.params;
    const { hosts } = req.body || {};

    if (!Array.isArray(hosts) || hosts.length === 0) {
      return res.status(400).json({
        code:    'VALIDATION_ERROR',
        message: 'Request body must contain a non-empty "hosts" array',
      });
    }

    // Guard against runaway payloads.
    if (hosts.length > 500) {
      return res.status(400).json({
        code:    'VALIDATION_ERROR',
        message: `Too many hosts — maximum 500 per request, got ${hosts.length}`,
      });
    }

    let col;
    try {
      col = await getDevicesCol();
    } catch (err) {
      console.error('[provision-stub] Cannot reach MongoDB:', err.message);
      return res.status(503).json({ code: 'DB_UNAVAILABLE', message: 'Device store unavailable' });
    }

    // Provision all hosts, collecting individual results (partial failure is allowed).
    const actorId = req.user?.userId || req.user?.id || 'system';
    const results = await Promise.all(hosts.map((h) => provisionOne(h, col, { runId, priv: runStore.get(runId, h.ip), actorId })));

    const provisioned = results.filter((r) => r.status === 'provisioned').length;
    const failed      = results.filter((r) => r.status === 'failed').length;

    console.log(`[provision-stub] Run ${runId}: ${provisioned} provisioned, ${failed} failed`);
    for (const r of results) {
      if (r.status === 'failed') {
        console.warn(`[provision-stub] Run ${runId}: ${r.ip || '(no ip)'} rejected — ${r.error || 'no reason given'}`);
      }
    }

    // Invalidate topology cache so the next GET /api/v1/topology picks up new devices immediately.
    if (provisioned > 0) {
      topologyStub.bustTopologyCache();
    }

    // 207 Multi-Status when some succeeded and some failed; 201 on full success.
    const status = failed > 0 && provisioned > 0 ? 207 : failed > 0 ? 422 : 201;
    return res.status(status).json({ results, provisioned, failed });
  };
}

module.exports = { createProvisionHandler, linkCpeToBts };
