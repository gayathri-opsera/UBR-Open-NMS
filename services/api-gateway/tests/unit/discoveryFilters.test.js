'use strict';
const { validateFilters, applyFilters, MAX_FILTERS } = require('../../src/lib/discoveryFilters');

const hosts = [
  { ip: '10.0.0.5', deviceRole: 'CPE', mib2: { sysDescr: 'Senao EOC v8.7.1', sysName: 'bts-mh-01', sysLocation: 'Mumbai tower', ifCount: 4 } },
  { ip: '10.0.1.9:1161', deviceRole: 'BTS', mib2: { sysDescr: 'Cisco IOS 15.2', sysName: 'core', sysLocation: 'Delhi', ifCount: 24 } },
  { ip: '10.0.2.1', genericDeviceType: 'Switch', mib2: { sysDescr: '', ifCount: 0 } },
];
const f = (field, operator, value) => ({ field, operator, value });

describe('REQ-02 discovery filters', () => {
  test('no filters keeps every host', () => expect(applyFilters(hosts, [])).toHaveLength(3));
  test('ANDed filters', () => {
    expect(applyFilters(hosts, [f('device_type', 'equals', 'CPE'), f('sys_descr', 'contains', 'v8.7')]).map((h) => h.ip)).toEqual(['10.0.0.5']);
    expect(applyFilters(hosts, [f('device_type', 'equals', 'CPE'), f('sys_descr', 'contains', 'cisco')])).toHaveLength(0);
  });
  test('string operators', () => {
    expect(applyFilters(hosts, [f('sys_name', 'starts_with', 'BTS')])).toHaveLength(1);
    expect(applyFilters(hosts, [f('device_type', 'not_equals', 'CPE')])).toHaveLength(2);
  });
  test('integer operators', () => {
    expect(applyFilters(hosts, [f('interface_count', 'gt', '2')]).map((h) => h.ip)).toEqual(['10.0.0.5', '10.0.1.9:1161']);
    expect(applyFilters(hosts, [f('interface_count', 'eq', '24')])).toHaveLength(1);
    expect(applyFilters(hosts, [f('interface_count', 'lt', '1')])).toHaveLength(1);
  });
  test('ip_cidr in_range ignores the :port suffix', () => {
    expect(applyFilters(hosts, [f('ip_cidr', 'in_range', '10.0.1.0/24')]).map((h) => h.ip)).toEqual(['10.0.1.9:1161']);
  });
  test('community_string compares with the run community; firmware from sysDescr', () => {
    expect(applyFilters(hosts, [f('community_string', 'equals', 'public')], { community: 'public' })).toHaveLength(3);
    expect(applyFilters(hosts, [f('community_string', 'equals', 'other')], { community: 'public' })).toHaveLength(0);
    expect(applyFilters(hosts, [f('firmware_version', 'starts_with', 'v8.7')])).toHaveLength(1);
  });
  test('validation', () => {
    expect(validateFilters(undefined)).toBeNull();
    expect(validateFilters([f('sys_name', 'contains', 'x')])).toBeNull();
    expect(validateFilters([f('nope', 'equals', 'x')])).toMatch(/unknown/);
    expect(validateFilters([f('sys_name', 'gt', 'x')])).toMatch(/not valid/);
    expect(validateFilters([f('interface_count', 'gt', 'abc')])).toMatch(/integer/);
    expect(validateFilters([f('sys_name', 'contains', '')])).toMatch(/needs a value/);
    expect(validateFilters(Array.from({ length: MAX_FILTERS + 1 }, () => f('sys_name', 'contains', 'x')))).toMatch(/at most/);
  });
});
