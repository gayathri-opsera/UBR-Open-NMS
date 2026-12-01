'use strict';

/**
 * Live device parameters — the bridge between an activated Product Definition and
 * the real device.
 *
 *   Product Definition (uploaded XML/JSON, activated)
 *        │  parameter_registry_entries  (ubrnms_productdef)
 *        ▼
 *   walk the definition's OID subtree on the device (read-only SNMP)
 *        │
 *        ▼
 *   device_parameter_values  (ubrnms)  — latest value(s) per definition parameter
 *        │
 *        ▼
 *   GET /api/framework/v1/devices/:id/parameters/current   (Node View)
 *
 * Only parameters that exist in the activated definition are ever read or exposed.
 * A parameter without an OID in the definition is reported UNMAPPED — nothing is guessed.
 */

const mongoose = require('mongoose');
const { walkSubtree, getOids, probeDevice, isUnreachable } = require('./snmpWalk');
const { fetchDeviceGps } = require('./deviceAttributes');
const { rebaseEntries } = require('./oidAliases');
const { applyFirmwareQuirks } = require('./firmwareQuirks');
const webSource = require('./webSource');
const standardMib = require('./standardMib');
const deviceAttributes = require('./deviceAttributes');
const topologyFields = require('./topologyFields');
const { aliasOfDevice } = require('./oidAliases');

const RADIO_NUM = { radio24: 0, radio1: 1, radio2: 2 };
const logger = require('../utils/logger');
const { deduplicateIds } = require('./wireframeBuilder');

// Background poll: every 5 minutes by default, and (for device-look screens) only the Summary page's OIDs —
// every other tab is read when somebody opens it (see refreshDevice's `groupIds`).
const POLL_INTERVAL_SECONDS = parseInt(process.env.LIVE_POLL_INTERVAL_SECONDS || '300', 10);
const STALE_AFTER_SECONDS   = POLL_INTERVAL_SECONDS * 2;
/** An on-demand read re-polls the device when the stored values are older than this. */
const ON_DEMAND_MAX_AGE_SECONDS = 15;

const PRODUCTDEF_DB = process.env.PRODUCTDEF_DB_NAME || 'ubrnms_productdef';

// ── Pure helpers (unit-tested) ────────────────────────────────────────────────

function normOid(oid) {
  if (!oid) return null;
  const s = String(oid).trim();
  if (!s || s.toLowerCase() === 'none') return null;
  return s.startsWith('.') ? s : `.${s}`;
}

function oidParts(oid) { return oid.split('.').filter(Boolean); }

/**
 * Walk roots for a set of OIDs: OIDs are grouped by enterprise root (first 7 arcs,
 * e.g. 1.3.6.1.4.1.52619) and each group is walked from its longest common prefix,
 * so one walk covers the whole definition instead of one request per parameter.
 */
function walkRoots(oids) {
  const groups = new Map();
  for (const oid of oids) {
    const parts = oidParts(oid);
    const key = parts.slice(0, 7).join('.');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(parts);
  }
  const roots = [];
  for (const list of groups.values()) {
    let prefix = list[0];
    for (const p of list.slice(1)) {
      let i = 0;
      while (i < prefix.length && i < p.length && prefix[i] === p[i]) i++;
      prefix = prefix.slice(0, i);
    }
    // Every OID identical (a lone leaf): walk its parent so the scalar/row instance is reached.
    if (list.every((p) => p.length === prefix.length)) prefix = prefix.slice(0, -1);
    roots.push(`.${prefix.join('.')}`);
  }
  return roots;
}

/**
 * Assign walked varbinds to definition parameters.
 * A varbind belongs to every parameter whose OID is a prefix of it (exact match or followed by '.'); several parameters
 * may legitimately share one OID. Overlap is normal on a Custom UI screen: a table COLUMN (all rows, e.g. one value per
 * radio in a "Radio columns" matrix) next to a field bound to ONE ROW of that column (column.2 on a radio's page). Each
 * gets its own values; the row index is what remains after the parameter's own OID.
 *
 * @returns {Map<string, Array<{index:string, raw:string}>>} keyed by `${groupId}::${parameterId}`
 */
function mapVarbinds(entries, varbinds) {
  const byOid = new Map();
  for (const e of entries) {
    const oid = normOid(e.snmpOid);
    if (!oid) continue;
    if (!byOid.has(oid)) byOid.set(oid, []);
    byOid.get(oid).push(e);
  }
  const oids = Array.from(byOid.keys());

  const result = new Map();
  for (const vb of varbinds) {
    for (const match of oids) {
      if (!(vb.oid === match || vb.oid.startsWith(`${match}.`))) continue;
      const rest = vb.oid.slice(match.length).replace(/^\./, '');
      for (const e of byOid.get(match)) {
        const key = `${e.groupId}::${e.parameterId}`;
        if (!result.has(key)) result.set(key, []);
        result.get(key).push({ index: rest, raw: vb.value });
      }
    }
  }
  // A lone ".0" is the SNMP scalar instance and carries no row index. When a column has
  // several instances, ".0" is just the first row of a table (e.g. ports numbered 0 and 1)
  // and keeps its index so the rows stay distinguishable.
  for (const list of result.values()) {
    if (list.length === 1 && list[0].index === '0') list[0].index = '';
  }
  return result;
}

/**
 * Entries the walk produced nothing for, as the instance OIDs to read with a plain GET (`<oid>.0`).
 * A walk can miss a value the device does hold (agents whose GETNEXT/GETBULK skips or loops — see
 * snmpWalk.getOids); a GET of the scalar instance still works there. For a table column `.0` is simply
 * "no such instance" and is dropped, so asking is harmless. Entries that already have a value are never
 * re-read, and nothing is returned for entries without an OID.
 */
function scalarGetTargets(entries, mapped) {
  const out = new Set();
  for (const e of entries || []) {
    const oid = normOid(e.snmpOid);
    if (!oid) continue;
    const have = mapped.get(`${e.groupId}::${e.parameterId}`);
    if (have && have.length) continue;
    out.add(`${oid}.0`);
  }
  return Array.from(out);
}

/** Fill-only merge of GET varbinds into the walk result: a value the walk found is never overwritten. */
function mergeScalarGets(entries, mapped, varbinds) {
  if (!varbinds || !varbinds.length) return mapped;
  for (const [key, instances] of mapVarbinds(entries, varbinds)) {
    const have = mapped.get(key);
    if (!have || !have.length) mapped.set(key, instances);
  }
  return mapped;
}

/**
 * Walk result → values, then a GET for whatever the walk missed. Never throws: the GET step is best effort.
 */
async function mapWithGetFallback(entries, varbinds, { host, port, community, timeoutMs, retries }) {
  const mapped = mapVarbinds(entries, varbinds);
  const targets = scalarGetTargets(entries, mapped);
  if (targets.length) {
    const got = await getOids({ host, port, community, oids: targets, timeoutMs, retries }).catch(() => []);
    mergeScalarGets(entries, mapped, got);
  }
  return mapped;
}

/** Resolve an enum label from the raw SNMP value using the definition's "Label(n)" values. */
function resolveDisplay(entry, raw) {
  if (raw == null || raw === '') return raw;
  const values = Array.isArray(entry.enumValues) ? entry.enumValues : [];
  if (!values.length) return raw;
  const wanted = String(raw).trim();
  for (const v of values) {
    const m = /\((-?\d+)\)\s*$/.exec(v);
    if (m && m[1] === wanted) return v;
  }
  const exact = values.find((v) => v === wanted || v.split(':')[0] === wanted);
  return exact || raw;
}

/**
 * Make parameter ids unique within each group (an id repeated in several sub-groups is
 * prefixed with its sub-group — the same rule the wireframe builder applies). Without this
 * two parameters share one `group::parameterId` key and their values merge.
 * Entry order is preserved.
 */
function dedupeEntries(entries) {
  const byGroup = new Map();
  entries.forEach((e, i) => {
    const gid = e.groupId || 'default';
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid).push({ e, i });
  });
  const out = new Array(entries.length);
  for (const list of byGroup.values()) {
    const unique = deduplicateIds(list.map((x) => x.e));
    list.forEach((x, k) => { out[x.i] = unique[k]; });
  }
  return out;
}

/** Groups in definition order; parameters ordered by displayOrder then document order. */
function groupEntries(entries) {
  const sorted = [...entries].sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const groups = new Map();
  for (const e of sorted) {
    const gid = e.groupId || 'default';
    if (!groups.has(gid)) groups.set(gid, { groupId: gid, params: [] });
    groups.get(gid).params.push(e);
  }
  for (const g of groups.values()) {
    g.params = g.params
      .map((p, i) => ({ p, i }))
      // displayOrder 0/unset keeps document order after any explicitly ordered parameters
      .sort((a, b) => {
        const ka = a.p.displayOrder > 0 ? a.p.displayOrder : Number.MAX_SAFE_INTEGER;
        const kb = b.p.displayOrder > 0 ? b.p.displayOrder : Number.MAX_SAFE_INTEGER;
        return ka < kb ? -1 : ka > kb ? 1 : a.i - b.i;
      })
      .map((x) => x.p);
  }
  return Array.from(groups.values());
}

const titleCase = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * Build the parameters/current response from the definition entries and the stored poll.
 */
function buildCurrentResponse({ device, definition, doc, now = new Date() }) {
  const stored = new Map();
  for (const v of (doc && doc.values) || []) stored.set(`${v.groupId}::${v.parameterId}`, v);
  const docCollectedAt = doc && doc.collectedAt ? new Date(doc.collectedAt) : null;
  const pollStatus = (doc && doc.pollStatus) || 'NOT_POLLED';
  // Scoped polls (Summary in the background, one tab when opened) record when each group was last read; a document
  // without groupReadAt comes from a full poll and every group shares collectedAt.
  const groupReadAt = doc && doc.groupReadAt ? doc.groupReadAt : null;

  const groups = groupEntries(definition.entries).map((g) => ({
    groupId: g.groupId,
    label: titleCase(g.groupId),
    parameters: g.params.map((e) => {
      const collectedAt = groupReadAt ? (groupReadAt[e.groupId] ? new Date(groupReadAt[e.groupId]) : null) : docCollectedAt;
      const ageSeconds = collectedAt ? (now - collectedAt) / 1000 : Infinity;
      const key = `${e.groupId}::${e.parameterId}`;
      const hasOid = !!normOid(e.snmpOid);
      const sv = stored.get(key);
      const storedInst = (sv && sv.instances) || [];
      const placeholderRaw = storedInst.length && storedInst.every((i) => i.placeholder) ? storedInst[0].raw : null;
      const fromOther = storedInst.find((i) => i.web || i.src);
      const instances = storedInst.filter((i) => !i.placeholder).map((i) => ({
        index: i.index, value: i.raw, display: i.display !== undefined ? i.display : resolveDisplay(e, i.raw),
      }));
      instances.sort((a, b) => a.index.localeCompare(b.index, undefined, { numeric: true }));

      let readStatus;
      if (instances.length) readStatus = 'SUCCESS';          // a value from the device wins, even without an OID (OFDMA)
      else if (!hasOid) readStatus = 'UNMAPPED';
      else if (placeholderRaw !== null) readStatus = 'PLACEHOLDER';
      else if (collectedAt && pollStatus === 'OK') readStatus = 'NO_SUCH_OBJECT';
      else if (pollStatus === 'UNREACHABLE') readStatus = 'UNREACHABLE';
      else readStatus = 'UNKNOWN';

      let freshnessState;
      if (readStatus === 'UNMAPPED') freshnessState = 'UNMAPPED';
      else if (readStatus === 'SUCCESS') freshnessState = ageSeconds <= STALE_AFTER_SECONDS && pollStatus === 'OK' ? 'FRESH' : 'STALE';
      else freshnessState = 'FAILED';

      return {
        parameterId: e.parameterId,
        subGroup: e.subGroup || null,
        label: e.displayName || e.parameterId,
        dataType: (e.dataType || '').toString(),
        unit: e.unit || '',
        value: instances.length ? instances[0].value : null,
        display: instances.length ? instances[0].display : null,
        isTable: instances.length > 1 || (instances.length === 1 && instances[0].index !== ''),
        instances,
        freshnessState,
        readStatus,
        ...(fromOther ? { source: fromOther.src || 'web' } : {}),
        collectedAt: collectedAt ? collectedAt.toISOString() : null,
        lastSuccessAt: instances.length && collectedAt ? collectedAt.toISOString() : null,
        ...(readStatus === 'UNMAPPED' ? { failureReason: 'no OID in product definition' } : {}),
        ...(readStatus === 'PLACEHOLDER' ? { failureReason: `device agent returned a placeholder (${placeholderRaw})` } : {}),
        ...(readStatus === 'UNREACHABLE' && doc && doc.pollError ? { failureReason: doc.pollError } : {}),
        pollIntervalSeconds: POLL_INTERVAL_SECONDS,
        registryVersion: definition.registryVersion,
        productDefinitionId: definition.productDefinitionId,
        uiVisibleTo: e.uiVisibleTo, // consumed by the route's visibility filter, stripped there
      };
    }),
  }));

  return {
    status: 'ok',
    data: {
      deviceId: String(device._id),
      productDefinitionId: definition.productDefinitionId,
      registryVersion: definition.registryVersion,
      collectedAt: docCollectedAt ? docCollectedAt.toISOString() : null,
      pollStatus,
      ...(doc && doc.pollError && pollStatus !== 'OK' ? { pollError: doc.pollError } : {}),
      groups,
    },
  };
}

// ── Mongo access ──────────────────────────────────────────────────────────────

function client() {
  if (mongoose.connection.readyState !== 1) return null;
  return mongoose.connection.client;
}
function productDefDb() { const c = client(); return c ? c.db(PRODUCTDEF_DB) : null; }
function nmsDb() { return mongoose.connection.readyState === 1 ? mongoose.connection.db : null; }
function valuesCol() { const d = nmsDb(); return d ? d.collection('device_parameter_values') : null; }

/**
 * Load the ACTIVE version's parameter registry for a product definition.
 * @returns {Promise<null | { productDefinitionId, versionId, registryVersion, vendor, entries }>}
 */
async function loadDefinition(productDefinitionId) {
  const db = productDefDb();
  if (!db || !productDefinitionId) return null;
  const active = await db.collection('product_definition_active_versions').findOne({ productDefinitionId });
  if (!active) return null;
  // Support both field names: Java service writes `activeVersionId`, gateway-native
  // lifecycle handler writes `versionId`. Accept whichever is present.
  const resolvedVersionId = active.activeVersionId || active.versionId || null;
  if (!resolvedVersionId) return null;
  const entries = await db.collection('parameter_registry_entries')
    .find({ productDefinitionId, versionId: resolvedVersionId }).toArray();
  if (!entries.length) return null;
  return {
    productDefinitionId,
    versionId: resolvedVersionId,
    registryVersion: String(active.registryVersion ?? ''),
    vendor: active.vendor || null,
    entries: dedupeEntries(entries),
  };
}

/** The single active definition for a vendor, or null when there is none or it is ambiguous. */
async function findDefinitionIdByVendor(vendor) {
  const db = productDefDb();
  if (!db || !vendor || /^(unknown|not available)$/i.test(vendor)) return null;
  const rows = await db.collection('product_definition_active_versions')
    .find({ vendor: new RegExp(`^${vendor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).toArray();
  return rows.length === 1 ? rows[0].productDefinitionId : null;
}

/**
 * Pick the product definition to link a device to: the first candidate that has an ACTIVE
 * registry, otherwise the single active definition of the device's vendor.
 * (Candidates can be stale ids — e.g. the gateway's built-in OID map names 'Configurations_GUI'
 * while the activated definition is 'eoc-configurations-gui'.)
 */
async function resolveDefinitionId(candidates, vendor) {
  for (const id of candidates) {
    if (!id) continue;
    // Try Java product definition first (parameter registry exists for this id)
    if (await loadDefinition(id).catch(() => null)) return id;
    // Also check MongoDB node_view_wireframes — MIB Builder published descriptors use their
    // descriptorId as productDefinitionId and persist an ACTIVE wireframe at publish time.
    // Use the native MongoDB connection (same one liveParameters.js uses everywhere).
    try {
      const db = nmsDb();
      if (db) {
        const wf = await db.collection('node_view_wireframes').findOne(
          { productDefinitionId: id, status: 'ACTIVE' },
          { projection: { 'wireframe.groups': 1, _id: 0 } },
        );
        if (wf?.wireframe?.groups?.length) return id;
      }
    } catch { /* store unavailable — skip */ }
  }
  return findDefinitionIdByVendor(vendor);
}

/**
 * Make sure the device points at an ACTIVE definition. A stale link (the definition was
 * re-created, or provisioning used a built-in id) is re-resolved by vendor and written back.
 * @returns {Promise<string|null>} the definition id, or null when none applies
 */
async function ensureDefinitionLink(device) {
  const id = await resolveDefinitionId([device.productDefinitionId], device.manufacturer || device.vendor);
  if (id && id !== device.productDefinitionId) {
    const c = client();
    if (c) {
      for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
        await c.db(dbName).collection('devices')
          .updateOne({ _id: device._id }, { $set: { productDefinitionId: id, updatedAt: new Date() } }).catch(() => {});
      }
    }
    logger.info({ msg: 'device re-linked to active product definition', deviceId: String(device._id), from: device.productDefinitionId || null, to: id });
    device.productDefinitionId = id;
  }
  return id || null;
}

/** Set / clear fields on the device record (whichever store holds it). */
async function updateDeviceFields(deviceId, set = {}, unset = {}) {
  const c = client();
  if (!c) return false;
  for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
    try {
      const col = c.db(dbName).collection('devices');
      const doc = await col.findOne({ $or: [{ _id: deviceId }, { serialNumber: deviceId }, { deviceId }, { ipAddress: deviceId }] }, { projection: { _id: 1 } });
      if (!doc) continue;
      const upd = {};
      if (Object.keys(set).length) upd.$set = { ...set, updatedAt: new Date() };
      if (Object.keys(unset).length) upd.$unset = unset;
      await col.updateOne({ _id: doc._id }, upd);
      return true;
    } catch { /* store missing */ }
  }
  return false;
}

async function findDevice(deviceId) {
  const c = client();
  if (!c) return null;
  for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
    try {
      const doc = await c.db(dbName).collection('devices').findOne({
        $or: [{ _id: deviceId }, { serialNumber: deviceId }, { deviceId }, { ipAddress: deviceId }],
      });
      if (doc) return doc;
    } catch { /* store missing */ }
  }
  return null;
}

// ── GPS ───────────────────────────────────────────────────────────────────────

const LAT_IDS = new Set(['latitude', 'lat', 'gpslatitude']);
const LNG_IDS = new Set(['longitude', 'lng', 'lon', 'gpslongitude']);

/**
 * If the definition declares latitude/longitude parameters, publish the live values
 * on the device record so the topology map shows the device-reported position.
 * Definitions without such parameters leave coordinates untouched.
 */
async function applyGps(device, definition, mapped) {
  const find = (ids) => definition.entries.find((e) => ids.has(String(e.parameterId).toLowerCase()));
  const latE = find(LAT_IDS);
  const lngE = find(LNG_IDS);
  if (!latE || !lngE) return false;
  const first = (e) => (mapped.get(`${e.groupId}::${e.parameterId}`) || [])[0];
  const lat = parseFloat(first(latE)?.raw);
  const lng = parseFloat(first(lngE)?.raw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return false;
  const c = client();
  if (!c) return false;
  const source = `snmp ${latE.snmpOid},${lngE.snmpOid}`;
  for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
    await c.db(dbName).collection('devices').updateOne(
      { _id: device._id },
      { $set: { latitude: lat, longitude: lng, locationSource: source, updatedAt: new Date() } },
    ).catch(() => {});
  }
  try { require('../routes/topology.stub').bustTopologyCache(); } catch { /* optional */ }
  return true;
}

/**
 * Coordinates the device publishes always win. Each poll reads the device's own GPS (two GETs); when it
 * reports a usable position it replaces whatever is stored — typed in by an admin, picked on the map, or an
 * earlier device reading. A device that reports nothing ("-NA-", no fix) leaves the stored position alone,
 * so a manual / map location stays until the device has a real one.
 * @returns {Promise<boolean>} true when the stored position changed
 */
async function applyDeviceGps(device) {
  try {
    const { host, port } = splitHostPort(device);
    const gps = await fetchDeviceGps({ host, port, community: device.snmpCommunity, sysObjectID: device.sysObjectID, sysLocation: device.sysLocation });
    if (!gps) return false;
    const c = client();
    if (!c) return false;
    let changed = false;
    for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
      const col = c.db(dbName).collection('devices');
      const cur = await col.findOne({ _id: device._id }, { projection: { latitude: 1, longitude: 1, locationSource: 1 } });
      if (!cur) continue;
      const same = Number.isFinite(cur.latitude) && Number.isFinite(cur.longitude) &&
        Math.abs(cur.latitude - gps.latitude) < 1e-7 && Math.abs(cur.longitude - gps.longitude) < 1e-7;
      if (same && cur.locationSource === gps.locationSource) continue;
      await col.updateOne({ _id: device._id }, { $set: { latitude: gps.latitude, longitude: gps.longitude, locationSource: gps.locationSource, updatedAt: new Date() } });
      if (!same) {
        changed = true;
        logger.info({ msg: 'device GPS published by device — stored position replaced', deviceId: String(device._id), db: dbName, from: [cur.latitude, cur.longitude], to: [gps.latitude, gps.longitude] });
      }
    }
    if (changed) { try { require('../routes/topology.stub').bustTopologyCache(); } catch { /* optional */ } }
    return changed;
  } catch (e) {
    logger.warn({ msg: 'device GPS read failed', deviceId: String(device._id), error: e.message });
    return false;
  }
}

/** A successful poll proves the device is reachable — keep "Last seen" current. */
async function markSeen(device, when) {
  const c = client();
  if (!c) return;
  for (const dbName of ['ubrnms_inventory', 'ubrnms']) {
    await c.db(dbName).collection('devices')
      .updateOne({ _id: device._id }, { $set: { lastSeenAt: when } }).catch(() => {});
  }
}

// ── Polling ───────────────────────────────────────────────────────────────────

/**
 * A device provisioned (or re-provisioned) at a new address must not keep showing the poll
 * outcome of its previous address — e.g. "UNREACHABLE" from when it still answered on another IP —
 * while its first poll is running. Live state is keyed by device id, so a stale document
 * outlives the address it was collected from. Removing it makes the Node View say "not polled
 * yet" instead of reporting a device that is up as unreachable. A healthy document for the same
 * address is left alone so its values stay visible.
 * @returns {Promise<boolean>} true when a stale document was removed
 */
async function resetStaleLiveState(device) {
  const col = valuesCol();
  if (!col || !device || device._id == null) return false;
  const id = String(device._id);
  const doc = await col.findOne({ _id: id }, { projection: { ipAddress: 1, pollStatus: 1 } });
  if (!doc || !doc.pollStatus) return false;   // nothing recorded → nothing stale
  if (doc.pollStatus === 'OK' && doc.ipAddress === device.ipAddress) return false;
  await col.deleteOne({ _id: id });
  return true;
}

/**
 * The definition as it applies to ONE device: its OIDs addressed under the enterprise root the
 * device really serves (newer firmware re-roots the tree — see oidAliases.js). The registry itself
 * is never changed; devices on the canonical root get the definition back untouched.
 */
function definitionForDevice(definition, device) {
  if (!definition) return definition;
  const entries = rebaseEntries(definition.entries, device && device.sysObjectID);
  return entries === definition.entries ? definition : { ...definition, entries };
}

function splitHostPort(device) {
  const raw = String(device.ipAddress || device.ip || '');
  const [host, p] = raw.includes(':') ? raw.split(':') : [raw, null];
  const port = parseInt(p, 10) || device.snmpPort || 161;
  return { host, port };
}

const inflight = new Map(); // deviceId → Promise

const HEADER_GROUP_ID = '__header';

/**
 * The groups the background poll (and "Refresh" on those screens) reads for a device-look screen: the Home / Summary
 * page (a Summary tab wherever it sits) and the Monitor page — nothing else — plus the header bar's values. Every other page/tab is read when it is opened.
 * A screen with neither page falls back to its first page + any Statistics sub menu. Returns null when the wireframe
 * carries no page information.
 */
function pickSummaryGroups(groups) {
  const withPage = (groups || []).filter((g) => g && g.groupId && g.groupId !== HEADER_GROUP_ID && g.uiPage);
  if (!withPage.length) return null;
  const quick = withPage.filter((g) => /^\s*(home|summary)\s*$/i.test(String(g.uiPage)) || /^\s*summary\s*$/i.test(String(g.uiTab || '')));
  const monitor = withPage.filter((g) => /^\s*monitor\s*$/i.test(String(g.uiPage)));
  let picked = [...quick, ...monitor];
  if (!picked.length) {
    // No Quick Start / Monitor page (e.g. a draft screen "Senao_draft1 > System | Wireless | … | Link Statistics"): the first
    // menu entry plus every Statistics entry. When all groups share one page, the sub menu is the menu level.
    const onePage = new Set(withPage.map((g) => g.uiPage)).size === 1;
    const levelOf = (g) => (onePage ? (g.uiParent || g.uiTab || g.groupId) : g.uiPage);
    const first = [...withPage].sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))[0];
    picked = withPage.filter((g) => levelOf(g) === levelOf(first) || /statistic|monitor/i.test(`${g.uiPage} ${g.uiParent || ''} ${g.uiTab || ''}`));
  }
  return new Set(picked.map((g) => g.groupId).concat(HEADER_GROUP_ID));
}

/**
 * Exact instance OIDs for the background (Summary/Statistics) poll: the rows the last WALK of each group found, so the poll
 * is a few plain GETs (~10 ms each on these agents) instead of GETBULKs over whole radio tables (0.4–1.2 s each).
 * Returns { oids, expect } (expect: rows per parameter that must come back), or null → walk: no recent walk of some group
 * (first read, new field, older than maxWalkAgeMs — which is also how new table rows get picked up). Values that came from
 * the device's web UI / standard MIBs are not read by GET. maxWalkAgeMs = Infinity: whatever rows were ever learned.
 */
function knownInstanceTargets(entries, stored, now = Date.now(), maxWalkAgeMs = 60 * 60_000) {
  const anyAge = maxWalkAgeMs === Infinity;       // fallback after a failed walk
  if (!stored || !Array.isArray(stored.values) || (!anyAge && !stored.walkedAt)) return null;
  const byKey = new Map(stored.values.map((v) => [`${v.groupId}::${v.parameterId}`, v.instances || []]));
  const oids = new Set();
  const expect = new Map();                       // `${groupId}::${parameterId}` → how many rows the last read found
  for (const e of entries) {
    const base = normOid(e.snmpOid);
    if (!base) continue;
    if (!anyAge) {
      const at = stored.walkedAt[e.groupId];
      if (!at || now - new Date(at).getTime() > maxWalkAgeMs) return null;
    }
    const key = `${e.groupId}::${e.parameterId}`;
    for (const i of byKey.get(key) || []) {
      if (i.web || i.src) continue;
      if (i.index === '' || i.index == null) { oids.add(base); oids.add(`${base}.0`); }   // the OID itself, or its scalar instance
      else oids.add(`${base}.${i.index}`);
      expect.set(key, (expect.get(key) || 0) + 1);
    }
  }
  return oids.size ? { oids: Array.from(oids), expect } : null;
}

/**
 * Read exactly the wanted OIDs of a scoped poll without walking the tables around them. Per table (OIDs sharing a parent) the
 * rows are learned from ONE column (a walk of that column alone: 1–2 requests), then every wanted column of that table is read
 * by plain GET for those rows. Scalars are asked both as the OID itself and as `.0`. A table whose column walk fails is skipped;
 * only when every table fails does the whole read fail (so the caller's reachability logic decides, not one slow column).
 */
async function readScopedByRows({ entries, host, port, community }) {
  const tables = new Map();       // parent OID → { first, bases }
  for (const e of entries) {
    const base = normOid(e.snmpOid);
    if (!base) continue;
    const parent = oidParts(base).slice(0, -1).join('.');
    if (!tables.has(parent)) tables.set(parent, { first: base, bases: new Set() });
    tables.get(parent).bases.add(base);
  }
  const targets = new Set();
  let failed = 0; let lastErr = null;
  for (const { first, bases } of tables.values()) {
    const rows = new Set();
    try {
      const vbs = await walkSubtree({ host, port, community, rootOid: first, timeoutMs: 3000, retries: 2, maxRepetitions: 10, overallTimeoutMs: 10000 });
      for (const vb of vbs) { const o = normOid(vb.oid); if (o && o.startsWith(`${first}.`)) rows.add(o.slice(first.length + 1)); }
    } catch (err) { failed += 1; lastErr = err; }
    for (const b of bases) {
      for (const r of rows) targets.add(`${b}.${r}`);
      targets.add(b); targets.add(`${b}.0`);
    }
  }
  if (tables.size && failed === tables.size) throw lastErr;
  return getOids({ host, port, community, oids: Array.from(targets), timeoutMs: 2000, retries: 1, overallTimeoutMs: 30000 });
}

const scopeCache = new Map();   // productDefinitionId → { at, set }

/**
 * Group scope of the background poll: a Set of groupIds for a device-look (layoutMode 'device') screen, or null = poll
 * the whole definition (classic screens, uploaded definitions, no wireframe).
 */
async function backgroundScope(productDefinitionId, definition) {
  if (!productDefinitionId) return null;
  const hit = scopeCache.get(productDefinitionId);
  if (hit && Date.now() - hit.at < 60_000) return hit.set;
  let set = null;
  try {
    const db = nmsDb();
    const wf = db ? await db.collection('node_view_wireframes').findOne(
      { productDefinitionId, status: 'ACTIVE' },
      { projection: { 'wireframe.groups.groupId': 1, 'wireframe.groups.uiPage': 1, 'wireframe.groups.uiParent': 1, 'wireframe.groups.uiTab': 1, 'wireframe.groups.displayOrder': 1 } },
    ) : null;
    if (wf && wf.wireframe && Array.isArray(wf.wireframe.groups)) set = pickSummaryGroups(wf.wireframe.groups);
    // an uploaded definition without a wireframe: its entries carry the page / sub menu / tab themselves
    if (!set && definition && Array.isArray(definition.entries)) {
      const byGroup = new Map();
      for (const e of definition.entries) if (e.groupId && !byGroup.has(e.groupId)) byGroup.set(e.groupId, { groupId: e.groupId, uiPage: e.uiPage, uiParent: e.uiParent, uiTab: e.uiTab, displayOrder: e.groupDisplayOrder });
      set = pickSummaryGroups([...byGroup.values()]);
    }
  } catch { return null; }
  scopeCache.set(productDefinitionId, { at: Date.now(), set });
  return set;
}

/**
 * Poll one device now: walk the OID subtrees of the wanted groups, persist (merge) the values.
 *   refreshDevice(device)                     → the background scope: Summary only for a device-look screen, else everything
 *   refreshDevice(device, { groupIds })       → just those groups (a tab being opened / refreshed)
 *   refreshDevice(device, { full: true })     → the whole definition (Parameters admin page)
 * Concurrent calls for the same device and scope share one walk. Never throws.
 */
function refreshDevice(device, opts = {}) {
  const groupIds = Array.isArray(opts.groupIds) && opts.groupIds.length ? [...new Set(opts.groupIds.map(String))].sort() : null;
  const key = String(device._id) + (groupIds ? `|${groupIds.join(',')}` : opts.full ? '|full' : '');
  if (inflight.has(key)) return inflight.get(key);
  const p = doRefresh(device, { groupIds, full: !!opts.full }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function doRefresh(device, { groupIds = null, full = false } = {}) {
  const col = valuesCol();
  if (!col) return { pollStatus: 'NOT_POLLED', error: 'database not connected' };
  const now = new Date();
  const base = {
    _id: String(device._id),
    deviceId: String(device._id),
    ipAddress: device.ipAddress,
    productDefinitionId: device.productDefinitionId || null,
    lastAttemptAt: now,
  };

  await ensureDefinitionLink(device);
  base.productDefinitionId = device.productDefinitionId || null;
  const definition = await loadEffectiveDefinition(device.productDefinitionId);
  if (definition && definition.registryVersion === 'ui-builder') {
    logger.info({
      msg:                'live poll: using MIB-builder wireframe OIDs',
      deviceId:           base._id,
      productDefinitionId: device.productDefinitionId,
      oidsCount:          definition.entries.length,
    });
  }

  if (!definition) {
    // No product definition — do a minimal SNMP GET of sysDescr to check reachability
    // so inventory / dashboard status stays accurate even for unprofiled devices.
    if (device.snmpCommunity) {
      const { host, port } = splitHostPort(device);
      try {
        await getOids({ host, port, community: device.snmpCommunity, oids: ['1.3.6.1.2.1.1.1.0'] });
        setDeviceOperationalStatus(String(device._id), 'ONLINE').catch(() => {});
        await applyDeviceGps(device);
        await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus: 'NOT_POLLED', pollError: 'no active product definition' } }, { upsert: true });
      } catch (err) {
        if (isUnreachable(err)) {
          setDeviceOperationalStatus(String(device._id), 'OFFLINE').catch(() => {});
        }
        await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus: isUnreachable(err) ? 'UNREACHABLE' : 'NOT_POLLED', pollError: 'no active product definition' } }, { upsert: true });
      }
    } else {
      await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus: 'NOT_POLLED', pollError: 'no active product definition' } }, { upsert: true });
    }
    return { pollStatus: 'NOT_POLLED' };
  }
  base.versionId = definition.versionId;
  base.registryVersion = definition.registryVersion;

  if (!device.snmpCommunity) {
    await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus: 'NO_CREDENTIALS', pollError: 'no SNMP credential stored for this device' } }, { upsert: true });
    return { pollStatus: 'NO_CREDENTIALS' };
  }

  // Which groups to read: the ones asked for (a tab), else the background scope (Summary for a device-look screen),
  // else everything. A scope that matches no OID falls back to everything rather than reading nothing.
  let groupSet = null;
  let touchCollected = true;                       // only background/full polls move the device-level collectedAt
  if (groupIds) { groupSet = new Set(groupIds); touchCollected = false; }
  else if (!full) groupSet = await backgroundScope(device.productDefinitionId, definition);
  let scoped = groupSet ? definition.entries.filter((e) => groupSet.has(e.groupId)) : definition.entries;
  // The few parameters the Topology map shows (RSSI, SNR, channel, MAC…) are read with the background poll even when their
  // group is not on Quick Start / Monitor — only those columns, not their whole tab. Their group's read time is left alone,
  // so opening that tab still reads it in full.
  const extraGroups = new Set();
  if (groupSet && !groupIds) {
    const keys = topologyFields.topologyKeys(definition.entries);
    const extra = definition.entries.filter((e) => !groupSet.has(e.groupId) && keys.has(`${e.groupId}::${e.parameterId}`));
    for (const e of extra) extraGroups.add(e.groupId);
    scoped = scoped.concat(extra);
  }
  if (groupSet && !scoped.length && groupIds) {
    // a tab with no OID of its own (fixed text / calculated fields only): nothing to read
    return { pollStatus: 'NOT_POLLED' };
  }
  if (groupSet && !scoped.length) {
    logger.warn({ msg: 'live poll: scope matches no OID — reading the whole definition', deviceId: base._id, scope: [...groupSet].slice(0, 8) });
    groupSet = null; scoped = definition.entries; touchCollected = true;
  }
  const entries = rebaseEntries(scoped, device.sysObjectID);   // OIDs as THIS device serves them
  const oids = entries.map((e) => normOid(e.snmpOid)).filter(Boolean);
  const { host, port } = splitHostPort(device);
  try {
    let varbinds = null;
    let viaGet = false;
    let walkFellBack = false;     // the walk was tried and failed; the rows were confirmed by GET instead
    let prevDoc = null;
    if (groupSet) prevDoc = await col.findOne({ _id: base._id }, { projection: { values: 1, groupReadAt: 1, walkedAt: 1, collectedAt: 1 } });
    const bgScope = !!groupSet && !groupIds;                       // the background (Summary) poll
    const getKnown = async (known) => {
      if (!known) return null;
      const got = await getOids({ host, port, community: device.snmpCommunity, oids: known.oids, timeoutMs: 2000, retries: 1, overallTimeoutMs: 20000 }).catch(() => []);
      const back = mapVarbinds(entries, got);
      for (const [key, n] of known.expect) if ((back.get(key) || []).length < n) return null;   // a row is gone — the table changed
      return got;
    };
    // Background poll: GET the rows the last walk found (an hour's worth), instead of walking radio tables again.
    if (bgScope) { varbinds = await getKnown(knownInstanceTargets(entries, prevDoc)); viaGet = !!varbinds; }
    if (!varbinds) {
      try {
        if (groupSet) {
          // Summary/Monitor in the background, or one tab: read only those OIDs (rows learned per table, then GET)
          varbinds = await readScopedByRows({ entries, host, port, community: device.snmpCommunity });
        } else {
          varbinds = [];
          for (const rootOid of walkRoots(oids)) {
            // retries: the agent on some radios is silent for ~8 s at a time; a poll that gave up after one
            // lost request would flag a healthy device UNREACHABLE until the next cycle.
            varbinds.push(...await walkSubtree({ host, port, community: device.snmpCommunity, rootOid, retries: 3 }));
          }
        }
      } catch (walkErr) {
        // A walk this agent cannot finish in time must not blind the poll: read the rows we already know by GET.
        varbinds = bgScope ? await getKnown(knownInstanceTargets(entries, prevDoc, Date.now(), Infinity)) : null;
        if (!varbinds) throw walkErr;
        viaGet = true; walkFellBack = true;
        logger.warn({ msg: 'live poll: walk failed — read the last known rows by GET instead', deviceId: base._id, host, err: walkErr.message });
      }
    }
    const mapped = applyFirmwareQuirks(entries, await mapWithGetFallback(entries, varbinds, { host, port, community: device.snmpCommunity }), device);
    await overlayWeb(entries, mapped, device, host, { withConfig: true });
    await refreshDeviceType(device, host, port).catch(() => {});
    const values = Array.from(mapped.entries()).map(([k, instances]) => {
      const [groupId, parameterId] = k.split('::');
      return { groupId, parameterId, instances };
    });
    // Merge: groups that were not read this time keep their stored values and their own read time.
    const readGroups = new Set(entries.map((e) => e.groupId).filter((g) => !extraGroups.has(g)));
    const readKeys = new Set(values.map((v) => `${v.groupId}::${v.parameterId}`));
    const prev = prevDoc;
    // whole groups are replaced; a topology-only group is replaced column by column
    const kept = prev && Array.isArray(prev.values)
      ? prev.values.filter((v) => (extraGroups.has(v.groupId) ? !readKeys.has(`${v.groupId}::${v.parameterId}`) : !readGroups.has(v.groupId)))
      : [];
    const groupReadAt = {};
    if (prev) {
      const legacyAt = prev.collectedAt || null;      // a full poll before groupReadAt existed: every kept group dates from it
      for (const v of kept) { const at = (prev.groupReadAt && prev.groupReadAt[v.groupId]) || legacyAt; if (at) groupReadAt[v.groupId] = at; }
      for (const [g, at] of Object.entries(prev.groupReadAt || {})) if (!readGroups.has(g) && !groupReadAt[g]) groupReadAt[g] = at;
    }
    for (const g of readGroups) groupReadAt[g] = now;
    // when each group's rows were last learned by a walk (the GET fast path above is valid for an hour after it)
    const walkedAt = { ...((prev && prev.walkedAt) || {}) };
    // (a walk that failed and was covered by GET counts too: it is retried in an hour, not on every poll)
    if (!viaGet || walkFellBack) for (const g of [...readGroups, ...extraGroups]) walkedAt[g] = now;
    await col.replaceOne({ _id: base._id }, {
      ...base, pollStatus: 'OK', pollError: null,
      collectedAt: touchCollected ? now : ((prev && prev.collectedAt) || now),
      values: [...kept, ...values], groupReadAt, walkedAt,
    }, { upsert: true });
    await markSeen(device, now);
    await applyGps(device, definition, mapped).catch((e) => logger.warn({ msg: 'live GPS update failed', err: e.message }));
    await applyDeviceGps(device);
    // Successful poll → ensure device is ONLINE in inventory/dashboard
    setDeviceOperationalStatus(String(device._id), 'ONLINE').catch(() => {});
    logger.info({ msg: 'live parameters refreshed', deviceId: base._id, host, scope: groupSet ? (groupIds ? 'groups' : 'summary') : 'full', via: viaGet ? 'get' : 'walk', groups: readGroups.size, varbinds: varbinds.length, mapped: values.length });
    return { pollStatus: 'OK' };
  } catch (err) {
    let pollStatus = isUnreachable(err) ? 'UNREACHABLE' : 'ERROR';
    // A slow or silent walk is not proof the device is down: the radios' agents answer a single GET in ~10 ms while a
    // GETBULK over a radio table can take a second per request. Decide reachability by a plain GET, never by the walk.
    if (pollStatus === 'UNREACHABLE') {
      const probe = await probeDevice({ host, port, community: device.snmpCommunity }).catch(() => ({ online: false }));
      if (probe.online) {
        const stored = await col.findOne({ _id: base._id }, { projection: { pollStatus: 1 } }).catch(() => null);
        // keep an OK status (the stored values are simply aging); otherwise say the read was slow, not that the device is gone
        const keep = stored && stored.pollStatus === 'OK' ? 'OK' : 'SLOW';
        await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus: keep, pollError: err.message } }, { upsert: true });
        setDeviceOperationalStatus(String(device._id), 'ONLINE').catch(() => {});
        logger.warn({ msg: 'live parameter read timed out but the device answers SNMP GET — not marking it unreachable', deviceId: base._id, host, port, err: err.message });
        return { pollStatus: keep, error: err.message };
      }
    }
    // keep the previous values/collectedAt so the UI can show them as stale
    await col.updateOne({ _id: base._id }, { $set: { ...base, pollStatus, pollError: err.message } }, { upsert: true });
    // Poll failed with UNREACHABLE → flip device to OFFLINE in inventory/dashboard
    if (pollStatus === 'UNREACHABLE') {
      setDeviceOperationalStatus(String(device._id), 'OFFLINE').catch(() => {});
    } else {
      // Non-timeout failure (partial walk, parse error…): decide by a plain GET so the
      // inventory/dashboard status never goes stale.
      probeDevice({ host, port, community: device.snmpCommunity })
        .then((r) => setDeviceOperationalStatus(String(device._id), r.online ? 'ONLINE' : 'OFFLINE'))
        .catch(() => {});
    }
    logger.warn({ msg: 'live parameter poll failed', deviceId: base._id, host, port, pollStatus, err: err.message });
    return { pollStatus, error: err.message };
  }
}

/**
 * Read-through poll of selected Monitor groups only — what the device's own statistics pages do
 * (they re-read their counters every 1–5 s while open). One small walk of just those OIDs; nothing
 * is stored, so the 60 s scheduler stays the only writer of device_parameter_values.
 * Only groups declared on the Monitor page are allowed (read-only statistics, never configuration).
 * @returns {Promise<{ pollStatus: string, collectedAt: string, groups: object[], error?: string }>}
 */
/**
 * Exact instance OIDs for a live read, taken from the row indexes of the last full poll — so a live refresh is a
 * handful of GETs instead of a walk of the whole table (a walk over a radio table takes 7+ s on these agents).
 * Returns null when the last poll does not cover every entry (first read, new field, stale data): the caller walks.
 * New table rows only appear after the next full poll (≤ 60 s) — fine for counters and measurements.
 */
function liveGetTargets(entries, storedDoc, now = Date.now(), maxAgeMs = 120_000) {
  if (!storedDoc || !Array.isArray(storedDoc.values) || !storedDoc.collectedAt) return null;
  if (now - new Date(storedDoc.collectedAt).getTime() > maxAgeMs) return null;
  const byKey = new Map(storedDoc.values.map((v) => [`${v.groupId}::${v.parameterId}`, v.instances || []]));
  const oids = [];
  for (const e of entries) {
    const base = normOid(e.snmpOid);
    if (!base) continue;
    const inst = byKey.get(`${e.groupId}::${e.parameterId}`);
    if (!inst || !inst.length) return null;                 // never read before (or nothing came back): need the walk
    for (const i of inst) oids.push(i.index === '' || i.index == null ? `${base}.0` : `${base}.${i.index}`);
  }
  return oids.length ? Array.from(new Set(oids)) : null;
}

/**
 * May this entry be read by the real-time (monitor-live) path? Either it is on the Monitor page of an uploaded
 * definition, or it belongs to a MIB Builder section the author turned "Live" on — and is read-only. Configuration
 * is never read live, whatever the section says.
 */
function isLiveEntry(definition, e) {
  if (!e) return false;
  if (e.uiPage === 'Monitor') return true;
  return !!definition && definition.registryVersion === 'ui-builder' && Number(e.liveRefreshSeconds) > 0 && e.readOnly !== false;
}

async function pollMonitorGroups(device, groupIds) {
  await ensureDefinitionLink(device);
  const definition = await loadEffectiveDefinition(device.productDefinitionId).catch(() => null);
  if (!definition) return { pollStatus: 'NOT_POLLED', collectedAt: new Date().toISOString(), groups: [], error: 'no active product definition' };
  const wanted = new Set(groupIds);
  const own = definition.entries.filter((e) => wanted.has(e.groupId) && isLiveEntry(definition, e));
  if (!own.length || !device.snmpCommunity) return { pollStatus: device.snmpCommunity ? 'NOT_POLLED' : 'NO_CREDENTIALS', collectedAt: new Date().toISOString(), groups: [] };
  const entries = rebaseEntries(own, device.sysObjectID);
  const oids = entries.map((e) => normOid(e.snmpOid)).filter(Boolean);
  const { host, port } = splitHostPort(device);
  const now = new Date();
  try {
    let varbinds = null;
    // Fast path: GET the exact instances known from the last full poll.
    const col = valuesCol();
    const stored = col ? await col.findOne({ _id: String(device._id) }, { projection: { values: 1, collectedAt: 1 } }).catch(() => null) : null;
    const targets = liveGetTargets(entries, stored);
    if (targets) {
      const got = await getOids({ host, port, community: device.snmpCommunity, oids: targets, timeoutMs: 2000, retries: 1 }).catch(() => []);
      // Only trust it if every requested instance answered; a gap means the table changed — walk instead.
      if (got.length >= targets.length) varbinds = got;
    }
    if (!varbinds) {
      varbinds = [];
      for (const rootOid of walkRoots(oids)) {
        varbinds.push(...await walkSubtree({ host, port, community: device.snmpCommunity, rootOid, timeoutMs: 2000, retries: 1, overallTimeoutMs: 8000 }));
      }
    }
    const mapped = applyFirmwareQuirks(entries, await mapWithGetFallback(entries, varbinds, { host, port, community: device.snmpCommunity, timeoutMs: 2000, retries: 1 }), device);
    await overlayWeb(entries, mapped, device, host, { withConfig: false });
    const values = Array.from(mapped.entries()).map(([k, instances]) => {
      const [groupId, parameterId] = k.split('::');
      return { groupId, parameterId, instances };
    });
    const body = buildCurrentResponse({
      device, definition: { ...definition, entries: own },
      doc: { pollStatus: 'OK', collectedAt: now, values }, now,
    });
    return { pollStatus: 'OK', collectedAt: now.toISOString(), groups: body.data.groups };
  } catch (err) {
    return { pollStatus: isUnreachable(err) ? 'UNREACHABLE' : 'ERROR', collectedAt: now.toISOString(), groups: [], error: err.message };
  }
}

/**
 * Second source for firmware whose SNMP agent cannot answer (firmwareQuirks.js): what the device's own web UI shows,
 * through the device's stored web login (devices.webCredentials). Fill-only — an SNMP value is never overwritten —
 * and only for the re-rooted firmware it was checked against. No stored login → nothing happens.
 */
async function overlayWeb(entries, mapped, device, host, { withConfig }) {
  // Standard MIBs first (no device credentials, vendor-independent), then — only if the device has a stored login — its web UI.
  const { port } = splitHostPort(device);
  await standardMib.overlay(entries, mapped, { host, port, community: device.snmpCommunity }).catch(() => {});
  if (!webSource.credentialsFor(device) || !aliasOfDevice(device && device.sysObjectID)) return;
  const radios = [...new Set(entries.map((e) => RADIO_NUM[String(e.groupId).split('.')[0]]).filter((n) => n !== undefined))];
  const snap = await webSource.snapshot(device, host, { radios, withConfig });
  if (snap) {
    webSource.overlay(entries, mapped, snap);
    const role = snap.config && snap.config.role;
    if (role && device.deviceType !== role) {   // e.g. a BTS discovered as "SWITCH" while its agent hid the role
      await updateDeviceFields(String(device._id), { deviceType: role, genericDeviceType: role }).catch(() => {});
      device.deviceType = role;
    }
  }
}

const typeChecked = new Map();   // deviceId → ms of the last attempt
const GENERIC_TYPES = new Set(['', 'RADIO', 'SWITCH', 'UNKNOWN', 'GENERIC']);

/**
 * A device provisioned before its role could be inferred keeps a generic type ("RADIO") forever. While its type is generic,
 * look at the link table again (a few single GETs, at most every 10 minutes) and correct the inventory record.
 */
async function refreshDeviceType(device, host, port) {
  const cur = String(device.deviceType || '').toUpperCase();
  if (!GENERIC_TYPES.has(cur) || !device.snmpCommunity) return;
  const id = String(device._id);
  if (Date.now() - (typeChecked.get(id) || 0) < 10 * 60_000) return;
  typeChecked.set(id, Date.now());
  const inferred = await deviceAttributes.inferRoleFromLink({ host, port, community: device.snmpCommunity, sysObjectID: device.sysObjectID }).catch(() => null);
  if (inferred && inferred.role && inferred.role !== cur) {
    await updateDeviceFields(id, { deviceType: inferred.role, genericDeviceType: inferred.role }).catch(() => {});
    device.deviceType = inferred.role;
    logger.info({ msg: 'device type corrected from the link table', deviceId: id, from: cur || 'none', to: inferred.role, source: inferred.source });
  }
}

const probeFailures = new Map(); // deviceId → consecutive failed liveness probes

/**
 * Update devices.status (the operational status visible in inventory and dashboards)
 * to `newStatus` only if it currently differs, to avoid unnecessary write amplification.
 */
async function setDeviceOperationalStatus(id, newStatus) {
  // Lifecycle states that must never be overwritten by a reachability result.
  const LOCKED = new Set(['DEPROVISIONED', 'PROVISIONING', 'RE-PROVISIONING', 'DISCOVERED']);
  try {
    const c = client();
    if (!c) return;
    // IDU devices live in ubrnms_inventory, everything else in ubrnms — keep both in step.
    for (const dbName of ['ubrnms', 'ubrnms_inventory']) {
      const devCol = c.db(dbName).collection('devices');
      const current = await devCol.findOne({ _id: id }, { projection: { status: 1, isDeprovisioned: 1 } });
      if (!current || current.isDeprovisioned || current.status === newStatus) continue;
      if (LOCKED.has(String(current.status || '').toUpperCase())) continue;
      await devCol.updateOne({ _id: id }, { $set: { status: newStatus, updatedAt: new Date() } });
      logger.info({ msg: 'device operational status updated', deviceId: id, db: dbName, from: current.status, to: newStatus });
    }
  } catch (e) {
    logger.warn({ msg: 'failed to update device operational status', deviceId: id, error: e.message });
  }
}

/**
 * Keep the stored poll status in step with the real-time liveness probe, so the Node View
 * does not wait for the 60 s cycle to notice that a device went away or came back.
 *  - 2 consecutive failed probes while stored status is OK → mark UNREACHABLE now + set devices.status=OFFLINE
 *  - a successful probe while stored status is not OK      → re-poll in the background + set devices.status=ONLINE
 * @returns {Promise<{ pollStatus: string, collectedAt: Date|null }>} the stored state afterwards
 */
async function syncWithProbe(device, online) {
  const col = valuesCol();
  if (!col) return { pollStatus: 'NOT_POLLED', collectedAt: null };
  const id = String(device._id);
  let doc = await col.findOne({ _id: id }, { projection: { pollStatus: 1, collectedAt: 1, lastAttemptAt: 1 } });
  if (online) {
    probeFailures.delete(id);
    // not straight after a poll that just failed: a slow agent would otherwise be re-walked on every probe
    const recentAttempt = doc && doc.lastAttemptAt && Date.now() - new Date(doc.lastAttemptAt).getTime() < 60_000;
    if (doc && doc.pollStatus && doc.pollStatus !== 'OK' && doc.pollStatus !== 'NOT_POLLED' && doc.pollStatus !== 'SLOW' && !inflight.has(id) && !recentAttempt) {
      logger.info({ msg: 'live probe: device answering again — re-polling', deviceId: id, was: doc.pollStatus });
      refreshDevice(device).catch(() => {});
      // Device is reachable again → flip back to ONLINE in inventory/dashboard
      setDeviceOperationalStatus(id, 'ONLINE').catch(() => {});
    }
  } else {
    const n = (probeFailures.get(id) || 0) + 1;
    probeFailures.set(id, n);
    if (n >= 2 && doc && doc.pollStatus === 'OK') {
      await col.updateOne({ _id: id }, { $set: { pollStatus: 'UNREACHABLE', pollError: 'device stopped answering SNMP (liveness probe)', lastAttemptAt: new Date() } });
      logger.info({ msg: 'live probe: device stopped answering — poll status set UNREACHABLE', deviceId: id });
      doc = { ...doc, pollStatus: 'UNREACHABLE' };
      // Device is unreachable → flip to OFFLINE in inventory/dashboard
      setDeviceOperationalStatus(id, 'OFFLINE').catch(() => {});
    }
  }
  return { pollStatus: (doc && doc.pollStatus) || 'NOT_POLLED', collectedAt: (doc && doc.collectedAt) || null };
}

/**
 * Returns ONLY cached/stored parameter values — never triggers an SNMP walk.
 * Use this for Node View page loads to keep latency < 100 ms.
 * If no stored data exists yet, returns empty values (first background poll will populate).
 * @returns {Promise<{ http: number, body: object }>}
 */
/**
 * Load the effective definition for a device: Java product definition first,
 * then MIB Builder wireframe synthetic definition as fallback.
 * Returns null when neither source has entries for the device's productDefinitionId.
 */
async function loadEffectiveDefinition(productDefinitionId) {
  const javaDefinition = await loadDefinition(productDefinitionId).catch(() => null);
  if (javaDefinition) return javaDefinition;
  if (!productDefinitionId) return null;
  try {
    const db = nmsDb();
    if (!db) return null;
    const wf = await db.collection('node_view_wireframes').findOne(
      { productDefinitionId, status: 'ACTIVE' },
      { projection: { 'wireframe.groups': 1, _id: 0 } },
    );
    if (!wf?.wireframe?.groups?.length) return null;
    const synthEntries = [];
    for (const g of wf.wireframe.groups) {
      for (const p of (g.parameters || [])) {
        if (p.snmpOid) {
          synthEntries.push({
            groupId:          g.groupId,
            parameterId:      p.parameterId,
            displayName:      p.displayName || p.parameterId,
            snmpOid:          p.snmpOid,
            dataType:         p.dataType || 'STRING',
            groupDisplayOrder: g.displayOrder || 1,
            displayOrder:     p.displayOrder || 0,
            readOnly:         p.readOnly !== false,
            enumValues:       p.enumValues || [],
            unit:             p.unit || null,
            liveRefreshSeconds: g.liveRefreshSeconds || 0,   // section-level real-time setting from the Builder
          });
        }
      }
    }
    if (!synthEntries.length) return null;
    return {
      productDefinitionId,
      versionId:       `ui-builder-${productDefinitionId}`,
      registryVersion: 'ui-builder',
      vendor:          null,
      entries:         synthEntries,
    };
  } catch { return null; }
}

async function getCachedOnly(device) {
  await ensureDefinitionLink(device);
  const definition = await loadEffectiveDefinition(device.productDefinitionId);
  if (!definition) {
    return { http: 200, body: { status: 'NO_ACTIVE_FRAMEWORK', error: {
      code: 'NO_ACTIVE_FRAMEWORK', message: 'This device has no active Product Definition framework association.' } } };
  }
  const col = valuesCol();
  const doc = col ? await col.findOne({ _id: String(device._id) }) : null;
  // Return whatever is cached — no SNMP triggered
  return { http: 200, body: buildCurrentResponse({ device, definition, doc }) };
}

/**
 * Current values for a device (parameters/current). Re-polls when the stored data is
 * older than ON_DEMAND_MAX_AGE_SECONDS or `force` is set.
 * @returns {Promise<{ http: number, body: object }>}
 */
async function getCurrent(device, { force = false, full = true } = {}) {
  await ensureDefinitionLink(device);
  const definition = await loadEffectiveDefinition(device.productDefinitionId);
  if (!definition) {
    return { http: 200, body: { status: 'NO_ACTIVE_FRAMEWORK', error: {
      code: 'NO_ACTIVE_FRAMEWORK', message: 'This device has no active Product Definition framework association.' } } };
  }
  const col = valuesCol();
  let doc = col ? await col.findOne({ _id: String(device._id) }) : null;
  const age = doc && doc.lastAttemptAt ? (Date.now() - new Date(doc.lastAttemptAt)) / 1000 : Infinity;
  if (force || age > ON_DEMAND_MAX_AGE_SECONDS) {
    await refreshDevice(device, { full });
    doc = col ? await col.findOne({ _id: String(device._id) }) : null;
  }
  return { http: 200, body: buildCurrentResponse({ device, definition, doc }) };
}

// ── Scheduler ─────────────────────────────────────────────────────────────────

let timer = null;

async function pollAll() {
  const db = nmsDb();
  if (!db) return;
  const devices = await db.collection('devices').find({
    isDeprovisioned: { $ne: true },
    snmpCommunity: { $nin: [null, ''] },
  }).toArray();
  const queue = [...devices];
  const worker = async () => { for (let d = queue.shift(); d; d = queue.shift()) await refreshDevice(d); };
  await Promise.all([worker(), worker(), worker()]);
}

function startScheduler() {
  if (timer || process.env.LIVE_POLL_DISABLED === 'true') return;
  const run = () => pollAll().catch((e) => logger.warn({ msg: 'live poll cycle failed', err: e.message }));
  setTimeout(run, 20_000).unref();
  timer = setInterval(run, POLL_INTERVAL_SECONDS * 1000);
  timer.unref();
  logger.info({ msg: 'live parameter polling scheduled', everySeconds: POLL_INTERVAL_SECONDS });
}

module.exports = {
  // pure
  normOid, walkRoots, pickSummaryGroups, knownInstanceTargets, mapVarbinds, scalarGetTargets, mergeScalarGets, isLiveEntry, liveGetTargets, resolveDisplay, groupEntries, buildCurrentResponse, dedupeEntries, splitHostPort,
  // io
  readScopedByRows, loadDefinition, loadEffectiveDefinition, definitionForDevice, findDefinitionIdByVendor, resolveDefinitionId, ensureDefinitionLink, findDevice, updateDeviceFields, refreshDevice, resetStaleLiveState, getCurrent, getCachedOnly, syncWithProbe, applyDeviceGps, pollMonitorGroups, startScheduler, pollAll,
  POLL_INTERVAL_SECONDS,
};
