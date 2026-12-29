/**
 * discoveryMibs.ts — MIBs the operator uploaded on the Discovery page.
 *
 * Each uploaded MIB is parsed by the product-definition service (parseMibFile); only the identity needed to
 * recognise a device is kept here (module, vendor, product line, enterprise OID). When a discovered device's
 * sysObjectID sits under a MIB's enterprise OID, that MIB's module / vendor / product line become part of the
 * device context the template scorer uses at provisioning (templateScorer.ts).
 */
export interface DiscoveryMib {
  moduleName: string;
  vendor: string;
  productLine: string;
  /** Enterprise OID the MIB hangs under, e.g. "1.3.6.1.4.1.14125". */
  enterpriseOid: string;
  objectCount: number;
  uploadedAt: string;
  fileName: string;
}

const KEY = 'ubrnms.discovery.mibs';

export function loadDiscoveryMibs(): DiscoveryMib[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function save(list: DiscoveryMib[]): DiscoveryMib[] {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full / disabled: keep in-memory only */ }
  return list;
}

export function addDiscoveryMib(m: DiscoveryMib): DiscoveryMib[] {
  return save([...loadDiscoveryMibs().filter((x) => x.moduleName !== m.moduleName), m]);
}

export function removeDiscoveryMib(moduleName: string): DiscoveryMib[] {
  return save(loadDiscoveryMibs().filter((x) => x.moduleName !== moduleName));
}

const norm = (o?: string | null) => (o ?? '').trim().replace(/^\./, '');

/** MIBs whose enterprise OID is an arc-boundary prefix of the device's sysObjectID. */
export function mibsForSysObjectId(sysObjectID: string | undefined, mibs: DiscoveryMib[] = loadDiscoveryMibs()): DiscoveryMib[] {
  const dev = norm(sysObjectID);
  if (!dev) return [];
  return mibs.filter((m) => { const e = norm(m.enterpriseOid); return !!e && (dev === e || dev.startsWith(`${e}.`)); });
}
