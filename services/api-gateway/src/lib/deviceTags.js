'use strict';
/**
 * REQ-04 device tagging helpers shared by the device and provisioning routes.
 *
 * Tags are {key, value} pairs. Older records hold plain strings ("snmp-discovered" or "city:Mumbai"), so every read
 * normalises them. A device needs at least one LOCATION tag (city, circle, site, state, country); without one it is
 * `taggingIncomplete`. The admin enforcement level ('warn' | 'block') decides whether such a device is also held back
 * from activation (`activationStatus: 'PENDING_TAGGING'`).
 */
const http = require('http');
const https = require('https');
const mongoose = require('mongoose');

const LOCATION_TAG_KEYS = ['city', 'circle', 'site', 'state', 'country'];
const LOCATION_SET = new Set(LOCATION_TAG_KEYS);

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = new Set();
  for (const t of tags) {
    let key; let value;
    if (typeof t === 'string') {
      const i = t.indexOf(':');
      if (i > 0) { key = t.slice(0, i); value = t.slice(i + 1); } else { key = 'label'; value = t; }
    } else if (t && typeof t === 'object') { key = t.key ?? t.category; value = t.value; }
    key = typeof key === 'string' ? key.trim().toLowerCase() : '';
    value = value == null ? '' : String(value).trim();
    if (!key || !value) continue;
    const id = `${key}:${value.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ key, value });
  }
  return out;
}

const hasLocationTag = (tags) => normalizeTags(tags).some((t) => LOCATION_SET.has(t.key));

let _level = { value: 'warn', at: 0 };
/** Admin-configured enforcement level ('warn' default). Cached for 10s. */
async function getEnforcementLevel() {
  if (Date.now() - _level.at < 10000) return _level.value;
  let value = 'warn';
  try {
    if (mongoose.connection.readyState === 1) {
      const doc = await mongoose.connection.db.collection('kpi_settings').findOne({ _id: 'global' });
      if (doc && (doc.taggingEnforcementLevel === 'block' || doc.taggingEnforcementLevel === 'warn')) value = doc.taggingEnforcementLevel;
    }
  } catch { /* keep default */ }
  _level = { value, at: Date.now() };
  return value;
}
const resetEnforcementCache = () => { _level = { value: 'warn', at: 0 }; };

/** Adds normalised tags, taggingIncomplete and activationStatus to a device payload. */
function decorate(doc, level = 'warn') {
  if (!doc || typeof doc !== 'object') return doc;
  const tags = normalizeTags(doc.tags);
  const taggingIncomplete = !hasLocationTag(tags);
  return {
    ...doc,
    tags,
    taggingIncomplete,
    activationStatus: taggingIncomplete && level === 'block' ? 'PENDING_TAGGING' : 'ACTIVE',
  };
}

/**
 * GPS-assisted suggestions: reverse-geocode (Nominatim-compatible) into city / state / country, plus a circle when
 * CIRCLE_MAPPING_JSON ({"Delhi": "Delhi-North", ...}, matched on city then state) is configured.
 * Off unless GPS_GEOCODING_ENABLED=true — only the coordinates are sent, nothing identifying the device.
 */
function geocodeEnabled() { return String(process.env.GPS_GEOCODING_ENABLED || '').toLowerCase() === 'true'; }

function getJson(url) {
  const lib = url.startsWith('https') ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { timeout: 6000, headers: { 'User-Agent': 'ubr-nms-gateway', Accept: 'application/json' } }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('geocode timeout')));
  });
}

async function suggestLocationTags(lat, lng, fetchJson = getJson) {
  if (!geocodeEnabled() || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const base = process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/reverse';
  let address;
  try { address = (await fetchJson(`${base}?lat=${lat}&lon=${lng}&format=json`)).address; } catch { return []; }
  if (!address) return [];
  const out = [];
  const city = address.city || address.town || address.village || address.municipality;
  if (city) out.push({ key: 'city', value: city });
  if (address.state) out.push({ key: 'state', value: address.state });
  if (address.country) out.push({ key: 'country', value: address.country });
  let map = {};
  try { map = JSON.parse(process.env.CIRCLE_MAPPING_JSON || '{}'); } catch { /* ignore bad mapping */ }
  const circle = map[city] || map[address.state];
  if (circle) out.splice(1, 0, { key: 'circle', value: String(circle) });
  return out;
}

module.exports = { LOCATION_TAG_KEYS, normalizeTags, hasLocationTag, decorate, getEnforcementLevel, resetEnforcementCache, suggestLocationTags, geocodeEnabled };
