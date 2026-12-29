/**
 * dashboardStats.ts — REQ-04 / REQ-05: dashboard counts from real devices, scoped by the dashboard's tag filters.
 *
 *  • a device is counted only when it matches EVERY tag filter (category:value, ANDed, case-insensitive)
 *  • devices without a location tag are never counted; they are reported as `excluded` so the widget can say so
 *    (still polled — just not counted until tagged)
 *  • `type:X` also matches a device whose deviceType is X, so devices tagged before type tags existed keep working
 */
export interface TagFilterLike { category: string; value: string }
export interface DeviceLike {
  id?: string; serialNumber?: string; deviceId?: string; status?: string; deviceType?: string;
  tags?: unknown; taggingIncomplete?: boolean; activationStatus?: string;
}
export interface AlarmLike { deviceId?: string; severity?: string }

const LOCATION_KEYS = ['city', 'circle', 'site', 'state', 'country'];
const lc = (s: unknown) => String(s ?? '').trim().toLowerCase();

function tagPairs(d: DeviceLike): Array<{ key: string; value: string }> {
  if (!Array.isArray(d.tags)) return [];
  return d.tags.flatMap((t) => {
    if (typeof t === 'string') { const i = t.indexOf(':'); return i > 0 ? [{ key: lc(t.slice(0, i)), value: lc(t.slice(i + 1)) }] : []; }
    if (t && typeof t === 'object') { const o = t as Record<string, unknown>; return [{ key: lc(o.key ?? o.category), value: lc(o.value) }]; }
    return [];
  });
}

export const isUntagged = (d: DeviceLike) =>
  typeof d.taggingIncomplete === 'boolean' ? d.taggingIncomplete : !tagPairs(d).some((t) => LOCATION_KEYS.includes(t.key));

export function matchesFilters(d: DeviceLike, filters: TagFilterLike[]): boolean {
  const pairs = tagPairs(d);
  return filters.every((f) => {
    const k = lc(f.category); const v = lc(f.value);
    if (pairs.some((p) => p.key === k && p.value === v)) return true;
    return k === 'type' && lc(d.deviceType) === v;
  });
}

const ids = (d: DeviceLike) => [d.id, d.serialNumber, d.deviceId].filter(Boolean).map(String);
const isOnline = (d: DeviceLike) => d.status === 'ONLINE' || d.status === 'UP';

export function computeDashboardStats(devices: DeviceLike[], alarms: AlarmLike[], filters: TagFilterLike[]) {
  const valid = filters.filter((f) => f.category.trim() && f.value.trim());
  const counted = devices.filter((d) => !isUntagged(d) && d.activationStatus !== 'PENDING_TAGGING' && matchesFilters(d, valid));
  // Excluded = untagged devices that would otherwise be in scope (they can't satisfy a location filter, so ignore those).
  const nonLocation = valid.filter((f) => !LOCATION_KEYS.includes(lc(f.category)));
  const excluded = devices.filter((d) => isUntagged(d) && matchesFilters(d, nonLocation)).length;

  const idSet = new Set(counted.flatMap(ids));
  const scopedAlarms = alarms.filter((a) => a.deviceId && idSet.has(String(a.deviceId)));
  const online = counted.filter(isOnline).length;
  return {
    counted: counted.length,
    excluded,
    stats: {
      total_devices: counted.length,
      online_devices: online,
      offline_devices: counted.length - online,
      active_alarms: scopedAlarms.length,
      critical_alarms: scopedAlarms.filter((a) => a.severity === 'CRITICAL').length,
      device_availability: counted.length ? Math.round((online / counted.length) * 100) : 0,
    } as Record<string, number>,
  };
}
