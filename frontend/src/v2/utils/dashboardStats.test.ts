import { describe, it, expect } from 'vitest';
import { computeDashboardStats } from './dashboardStats';

const d = (id: string, tags: unknown, extra: object = {}) => ({ id, tags, status: 'ONLINE', deviceType: 'CPE', ...extra });
const devices = [
  d('a', [{ key: 'city', value: 'Mumbai' }, { key: 'type', value: 'CPE' }]),
  d('b', [{ key: 'city', value: 'Mumbai' }, { key: 'type', value: 'BTS' }], { status: 'OFFLINE', deviceType: 'BTS' }),
  d('c', [{ key: 'city', value: 'Delhi' }, { key: 'type', value: 'CPE' }]),
  d('d', [{ key: 'type', value: 'CPE' }]),          // no location tag
  d('e', ['city:Mumbai'], { deviceType: 'Switch' }), // legacy string tag
];

describe('computeDashboardStats', () => {
  it('city:Mumbai counts only Mumbai devices, ignores untagged', () => {
    const r = computeDashboardStats(devices, [], [{ category: 'city', value: 'Mumbai' }]);
    expect(r.counted).toBe(3);
    expect(r.stats.offline_devices).toBe(1);
  });
  it('filters are ANDed (city:Mumbai AND type:CPE)', () => {
    expect(computeDashboardStats(devices, [], [{ category: 'city', value: 'Mumbai' }, { category: 'type', value: 'CPE' }]).counted).toBe(1);
  });
  it('type filter is free-form (type:Switch via deviceType)', () => {
    expect(computeDashboardStats(devices, [], [{ category: 'type', value: 'Switch' }]).counted).toBe(1);
  });
  it('reports untagged devices that are in scope as excluded', () => {
    const r = computeDashboardStats(devices, [], [{ category: 'type', value: 'CPE' }]);
    expect(r.counted).toBe(2);   // a, c
    expect(r.excluded).toBe(1);  // d
  });
  it('alarms are scoped to counted devices only', () => {
    const r = computeDashboardStats(devices, [{ deviceId: 'a', severity: 'CRITICAL' }, { deviceId: 'd', severity: 'CRITICAL' }, { deviceId: 'c' }], [{ category: 'city', value: 'Mumbai' }]);
    expect(r.stats.active_alarms).toBe(1);
    expect(r.stats.critical_alarms).toBe(1);
  });
  it('PENDING_TAGGING devices are not counted', () => {
    expect(computeDashboardStats([d('x', [{ key: 'city', value: 'Pune' }], { activationStatus: 'PENDING_TAGGING' })], [], []).counted).toBe(0);
  });
});
