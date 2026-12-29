'use strict';
const t = require('../../src/lib/deviceTags');

describe('REQ-04 deviceTags', () => {
  afterEach(() => { delete process.env.GPS_GEOCODING_ENABLED; delete process.env.CIRCLE_MAPPING_JSON; });

  test('normalizes strings and objects, drops blanks and duplicates', () => {
    expect(t.normalizeTags(['city:Mumbai', 'snmp-discovered', { key: 'Type', value: 'CPE' }, 'city:mumbai', { key: '', value: 'x' }]))
      .toEqual([{ key: 'city', value: 'Mumbai' }, { key: 'label', value: 'snmp-discovered' }, { key: 'type', value: 'CPE' }]);
    expect(t.normalizeTags(undefined)).toEqual([]);
  });

  test('location tag detection', () => {
    expect(t.hasLocationTag([{ key: 'type', value: 'BTS' }])).toBe(false);
    expect(t.hasLocationTag(['circle:Delhi-North'])).toBe(true);
    expect(t.hasLocationTag([])).toBe(false);
  });

  test('decorate flags incomplete devices and honours enforcement level', () => {
    const bare = { serialNumber: 'S1', tags: ['type:CPE'] };
    expect(t.decorate(bare, 'warn')).toMatchObject({ taggingIncomplete: true, activationStatus: 'ACTIVE' });
    expect(t.decorate(bare, 'block')).toMatchObject({ taggingIncomplete: true, activationStatus: 'PENDING_TAGGING' });
    expect(t.decorate({ tags: ['city:Pune'] }, 'block')).toMatchObject({ taggingIncomplete: false, activationStatus: 'ACTIVE' });
  });

  test('GPS suggestions are off unless enabled, never call the geocoder when off', async () => {
    const fetchJson = jest.fn();
    expect(await t.suggestLocationTags(19.07, 72.87, fetchJson)).toEqual([]);
    expect(fetchJson).not.toHaveBeenCalled();
  });

  test('GPS suggestions map address to city/state/country and configured circle', async () => {
    process.env.GPS_GEOCODING_ENABLED = 'true';
    process.env.CIRCLE_MAPPING_JSON = JSON.stringify({ Delhi: 'Delhi-North' });
    const fetchJson = jest.fn().mockResolvedValue({ address: { city: 'Delhi', state: 'Delhi', country: 'India' } });
    expect(await t.suggestLocationTags(28.6, 77.2, fetchJson)).toEqual([
      { key: 'city', value: 'Delhi' }, { key: 'circle', value: 'Delhi-North' }, { key: 'state', value: 'Delhi' }, { key: 'country', value: 'India' },
    ]);
  });

  test('geocoder failure yields no suggestions', async () => {
    process.env.GPS_GEOCODING_ENABLED = 'true';
    expect(await t.suggestLocationTags(1, 1, jest.fn().mockRejectedValue(new Error('down')))).toEqual([]);
  });
});
