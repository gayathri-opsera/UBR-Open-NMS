'use strict';
/**
 * REQ-02 post-walk discovery filters for the gateway's own SNMP-probe path (single IPs / host:port targets).
 * Mirrors services/discovery-service/internal/filter (CIDR scans run there) and the field catalogue in
 * services/discovery-service/config/mib2_filter_fields.yaml. Filters are ANDed; a host that fails any is dropped
 * from the RESULTS (the scan itself is unchanged).
 */
const net = require('net');

const MAX_FILTERS = 10;
const CATALOGUE = require('../config/discovery_filter_fields.json').filter_fields;
// ip_cidr is the scope row itself (always present, first); the catalogue lists the ADDITIONAL filter rows.
const FIELDS = { ip_cidr: { type: 'string', ops: ['equals', 'in_range'] } };
for (const f of CATALOGUE) FIELDS[f.field_key] = { type: f.value_type, ops: f.operators };

/** Returns an error message for the first invalid filter, or null. */
function validateFilters(filters) {
  if (filters === undefined || filters === null) return null;
  if (!Array.isArray(filters)) return 'filters must be an array';
  if (filters.length > MAX_FILTERS) return `at most ${MAX_FILTERS} filters are allowed`;
  for (const f of filters) {
    const def = f && FIELDS[f.field];
    if (!def) return `unknown filter field '${f && f.field}'`;
    if (!def.ops.includes(f.operator)) return `operator '${f.operator}' is not valid for field '${f.field}'`;
    if (f.value === undefined || f.value === null || String(f.value).trim() === '') return `filter '${f.field}' needs a value`;
    if (def.type === 'integer' && !Number.isInteger(Number(f.value))) return `filter '${f.field}' needs an integer value`;
  }
  return null;
}

function ipInCidr(ip, cidr) {
  const [base, bits] = String(cidr).split('/');
  const n = Number(bits);
  if (net.isIPv4(base) && net.isIPv4(ip) && Number.isInteger(n) && n >= 0 && n <= 32) {
    const toInt = (a) => a.split('.').reduce((x, o) => ((x << 8) | Number(o)) >>> 0, 0);
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    return ((toInt(ip) & mask) >>> 0) === ((toInt(base) & mask) >>> 0);
  }
  return false;
}

const ci = (s) => String(s ?? '').toLowerCase();
function matchString(val, op, want) {
  switch (op) {
    case 'equals': return ci(val) === ci(want);
    case 'not_equals': return ci(val) !== ci(want);
    case 'contains': return ci(val).includes(ci(want));
    case 'starts_with': return ci(val).startsWith(ci(want));
    default: return false;
  }
}

/** The value a host exposes for a filter field; undefined = the host cannot supply it (filter does not match). */
function fieldValue(host, field, ctx) {
  const m = host.mib2 || {};
  switch (field) {
    case 'ip_cidr': return String(host.ip || '').replace(/:\d+$/, '');
    case 'device_type': return host.deviceRole || host.genericDeviceType || (host.deviceInfo && host.deviceInfo.deviceType) || undefined;
    case 'community_string': return ctx && ctx.community;
    case 'sys_descr': return m.sysDescr ?? host.sysDescr;
    case 'sys_name': return m.sysName ?? host.sysName;
    case 'sys_location': return m.sysLocation ?? host.sysLocation;
    case 'interface_count': return m.ifCount ?? 0;
    case 'ssid': return host.ssid;
    case 'firmware_version': {
      if (host.firmwareVersion) return host.firmwareVersion;
      const d = m.sysDescr ?? host.sysDescr ?? '';
      const hit = /\b[vV]?\d+(?:\.\d+){1,3}[\w.-]*/.exec(d);
      return hit ? hit[0] : d || undefined;
    }
    default: return host[field] ?? m[field];
  }
}

function matches(host, f, ctx) {
  const v = fieldValue(host, f.field, ctx);
  if (v === undefined || v === null || v === '') return false;
  switch (f.field) {
    case 'ip_cidr': return f.operator === 'in_range' ? ipInCidr(v, f.value) : ci(v) === ci(f.value);
    case 'interface_count': {
      const a = Number(v); const b = Number(f.value);
      return f.operator === 'gt' ? a > b : f.operator === 'lt' ? a < b : a === b;
    }
    default: return matchString(v, f.operator, f.value);
  }
}

function applyFilters(hosts, filters, ctx = {}) {
  if (!Array.isArray(filters) || filters.length === 0) return hosts;
  return hosts.filter((h) => filters.every((f) => matches(h, f, ctx)));
}

module.exports = { MAX_FILTERS, FIELDS, CATALOGUE, validateFilters, applyFilters };
