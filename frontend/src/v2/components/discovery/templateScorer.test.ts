import { describe, it, expect } from 'vitest';
import {
  scoreTemplates,
  normalizeOid,
  type TemplateScorerInput,
  type ScoredTemplateDescriptor,
} from './templateScorer';

// ---------------------------------------------------------------------------
// Factory helpers (following the pattern in radioFit.test.ts)
// ---------------------------------------------------------------------------

function makeDescriptor(overrides: Partial<ScoredTemplateDescriptor> = {}): ScoredTemplateDescriptor {
  return {
    descriptorId: 'desc-default',
    screenName: 'Default Template',
    status: 'published',
    sectionCount: 1,
    objectCount: 5,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as ScoredTemplateDescriptor;
}

function makeDeviceContext(overrides: Partial<TemplateScorerInput> = {}): TemplateScorerInput {
  return {
    sysObjectID: '.1.3.6.1.4.1.52619.1.1',
    sysDescr: 'airMAX AC BTS firmware v8.7.1',
    deviceProfile: 'airMAX-AC',
    mibModules: ['UBIQUITI-AIRMAX-MIB'],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// normalizeOid helper
// ---------------------------------------------------------------------------

describe('normalizeOid', () => {
  it('adds a leading dot when absent', () => {
    expect(normalizeOid('1.3.6.1.4.1.41112')).toBe('.1.3.6.1.4.1.41112');
  });

  it('preserves existing leading dot', () => {
    expect(normalizeOid('.1.3.6.1.4.1.41112')).toBe('.1.3.6.1.4.1.41112');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeOid('  .1.3.6.1  ')).toBe('.1.3.6.1');
  });

  it('returns empty string for empty input', () => {
    expect(normalizeOid('')).toBe('');
  });

  it('returns empty string for undefined', () => {
    expect(normalizeOid(undefined)).toBe('');
  });

  it('returns empty string for null', () => {
    expect(normalizeOid(null)).toBe('');
  });
});

// ---------------------------------------------------------------------------
// scoreTemplates — scoring cases
// ---------------------------------------------------------------------------

describe('scoreTemplates', () => {
  // ── 1. Exact match — all four criteria hit → score 100 ──────────────────
  it('exact match: all four criteria score → total 100', () => {
    const device = makeDeviceContext({
      sysObjectID: '.1.3.6.1.4.1.52619.1.1',
      sysDescr: 'airMAX AC BTS firmware v8.7.1',
      deviceProfile: 'airMAX-AC',
      mibModules: ['UBIQUITI-AIRMAX-MIB'],
    });
    const descriptor = makeDescriptor({
      descriptorId: 'desc-ubnt-ac',
      screenName: 'airMAX AC BTS',           // substring match in sysDescr (+20)
      sysObjectId: '.1.3.6.1.4.1.52619.1.1', // exact prefix match (+40)
      deviceProfile: 'airMAX-AC',             // exact match (+30)
      mibModule: 'UBIQUITI-AIRMAX-MIB',       // in device.mibModules (+10)
    });

    const results = scoreTemplates(device, [descriptor]);
    expect(results).toHaveLength(1);
    expect(results[0].totalScore).toBe(100);
    expect(results[0].matchDetails).toEqual({
      sysObjectIdMatch: true,
      deviceProfileMatch: true,
      sysDescrMatch: true,
      mibModuleMatch: true,
    });
  });

  // ── 2. Partial match — only sysObjectID prefix → score 40 ───────────────
  it('partial match: sysObjectID prefix only → score 40', () => {
    const device = makeDeviceContext({
      sysObjectID: '.1.3.6.1.4.1.52619.1.1.5',
      sysDescr: 'Some Other Device',
      deviceProfile: 'different-profile',
      mibModules: [],
    });
    const descriptor = makeDescriptor({
      descriptorId: 'desc-prefix-only',
      screenName: 'No Match Template',
      sysObjectId: '.1.3.6.1.4.1.52619.1.1',  // prefix of device OID → +40
      deviceProfile: 'different-other',
      mibModule: 'SOME-OTHER-MIB',
    });

    const results = scoreTemplates(device, [descriptor]);
    expect(results[0].totalScore).toBe(40);
    expect(results[0].matchDetails.sysObjectIdMatch).toBe(true);
    expect(results[0].matchDetails.deviceProfileMatch).toBe(false);
    expect(results[0].matchDetails.mibModuleMatch).toBe(false);
  });

  // ── 3. No match — zero score ─────────────────────────────────────────────
  it('no match: zero score for all descriptors', () => {
    const device = makeDeviceContext({
      sysObjectID: '.1.3.6.1.4.1.9.1.2071',  // Cisco OID
      sysDescr: 'Cisco IOS Software',
      deviceProfile: 'cisco-isr',
      mibModules: ['CISCO-MIB'],
    });
    const descriptors = [
      makeDescriptor({
        descriptorId: 'desc-ubnt',
        screenName: 'Ubiquiti airMAX AC',
        sysObjectId: '.1.3.6.1.4.1.41112',
        deviceProfile: 'airMAX-AC',
        mibModule: 'UBIQUITI-AIRMAX-MIB',
      }),
      makeDescriptor({
        descriptorId: 'desc-juniper',
        screenName: 'Juniper EX Switch',
        sysObjectId: '.1.3.6.1.4.1.2636',
        deviceProfile: 'juniper-ex',
        mibModule: 'JUNIPER-MIB',
      }),
    ];

    const results = scoreTemplates(device, descriptors);
    expect(results).toHaveLength(2);
    results.forEach((r) => expect(r.totalScore).toBe(0));
  });

  // ── 4. Tie-breaking by updatedAt descending ──────────────────────────────
  it('tie-breaking: more recently updated descriptor ranks first', () => {
    const device = makeDeviceContext({
      sysObjectID: '.1.3.6.1.4.1.9.1',
      sysDescr: 'Other device',
      deviceProfile: 'other',
      mibModules: [],
    });
    const older = makeDescriptor({
      descriptorId: 'desc-older',
      screenName: 'Older Template',
      sysObjectId: '.1.3.6.1.4.1.9',  // prefix match → +40
      updatedAt: '2026-12-01T00:00:00Z',
    });
    const newer = makeDescriptor({
      descriptorId: 'desc-newer',
      screenName: 'Newer Template',
      sysObjectId: '.1.3.6.1.4.1.9',  // same prefix match → +40
      updatedAt: '2026-12-02T00:00:00Z',
    });

    // Pass older first to confirm tie-breaking overrides array order
    const results = scoreTemplates(device, [older, newer]);
    expect(results[0].descriptorId).toBe('desc-newer');
    expect(results[1].descriptorId).toBe('desc-older');
    expect(results[0].totalScore).toBe(results[1].totalScore);
  });

  // ── 5. Empty descriptors array → empty result ────────────────────────────
  it('empty descriptors array returns empty result', () => {
    const device = makeDeviceContext();
    expect(scoreTemplates(device, [])).toEqual([]);
  });

  // ── 6. Undefined / null device fields → zero score, no throw ────────────
  it('undefined device fields contribute zero points and do not throw', () => {
    const emptyDevice: TemplateScorerInput = {};
    const descriptor = makeDescriptor({
      descriptorId: 'desc-any',
      screenName: 'Any Template',
      sysObjectId: '.1.3.6.1.4.1.52619.1.1',
      deviceProfile: 'airMAX-AC',
      mibModule: 'UBIQUITI-AIRMAX-MIB',
    });

    expect(() => scoreTemplates(emptyDevice, [descriptor])).not.toThrow();
    const results = scoreTemplates(emptyDevice, [descriptor]);
    expect(results[0].totalScore).toBe(0);
    expect(results[0].matchDetails).toEqual({
      sysObjectIdMatch: false,
      deviceProfileMatch: false,
      sysDescrMatch: false,
      mibModuleMatch: false,
    });
  });

  // ── 7. Descriptor sysObjectId undefined → no sysObjectId points ─────────
  it('descriptor without sysObjectId contributes 0 points for OID match', () => {
    const device = makeDeviceContext();
    const descriptor = makeDescriptor({
      descriptorId: 'desc-no-oid',
      screenName: 'No OID Template',
      // sysObjectId intentionally absent
      deviceProfile: 'airMAX-AC',  // → +30
      mibModule: 'UBIQUITI-AIRMAX-MIB',  // → +10
    });

    const results = scoreTemplates(device, [descriptor]);
    // sysDescrMatch depends on 'No OID Template' being in sysDescr — it isn't
    expect(results[0].matchDetails.sysObjectIdMatch).toBe(false);
    expect(results[0].matchDetails.deviceProfileMatch).toBe(true);
    expect(results[0].matchDetails.mibModuleMatch).toBe(true);
    expect(results[0].totalScore).toBe(40); // 30 + 10
  });

  // ── 8. OID prefix boundary — no false positive on adjacent sibling ───────
  it('OID prefix boundary: .1.3.6.1.4.1.4 does NOT match .1.3.6.1.4.1.41112', () => {
    const device = makeDeviceContext({ sysObjectID: '.1.3.6.1.4.1.41112.1.4' });
    const descriptor = makeDescriptor({
      sysObjectId: '.1.3.6.1.4.1.4',  // must NOT match because .41112 ≠ .4.*
    });

    const results = scoreTemplates(device, [descriptor]);
    expect(results[0].matchDetails.sysObjectIdMatch).toBe(false);
  });

  // ── 9. Result is sorted: highest score first ─────────────────────────────
  it('results sorted by score descending', () => {
    const device = makeDeviceContext();
    const descriptors = [
      makeDescriptor({ descriptorId: 'low', screenName: 'Low' }),    // 0 pts
      makeDescriptor({
        descriptorId: 'high',
        screenName: 'airMAX AC BTS',  // sysDescr match → +20
        sysObjectId: '.1.3.6.1.4.1.52619.1.1',  // → +40
      }),
      makeDescriptor({
        descriptorId: 'mid',
        screenName: 'Mid',
        sysObjectId: '.1.3.6.1.4.1.52619.1.1',  // → +40 only
      }),
    ];

    const results = scoreTemplates(device, descriptors);
    expect(results[0].descriptorId).toBe('high');
    expect(results[0].totalScore).toBeGreaterThanOrEqual(results[1].totalScore);
    expect(results[1].totalScore).toBeGreaterThanOrEqual(results[2].totalScore);
  });

  // ── 10. Special regex characters in sysDescr are safe ───────────────────
  it('special characters in sysDescr do not cause errors (uses includes not regex)', () => {
    const device = makeDeviceContext({
      sysDescr: 'Device (v1.0) [a-z]+$ * test',
    });
    const descriptor = makeDescriptor({
      screenName: '(v1.0) [a-z]+$',  // would break a regex-based match
    });

    expect(() => scoreTemplates(device, [descriptor])).not.toThrow();
    const results = scoreTemplates(device, [descriptor]);
    expect(results[0].matchDetails.sysDescrMatch).toBe(true);
  });
});

describe('REQ-03 uploaded-MIB context', () => {
  const tpl = (id: string, mibModule: string, vendor: string) =>
    ({ descriptorId: id, screenName: id, status: 'published', updatedAt: '2026-01-01T00:00:00Z', mibModule, vendor, sectionCount: 1, objectCount: 1 }) as never;
  it('matches a template through the uploaded MIB (oid prefix + module)', () => {
    const r = scoreTemplates(
      { sysObjectID: '.1.3.6.1.4.1.14125.100.1', mibModules: ['engenius'], mibEnterprises: [{ moduleName: 'engenius', enterpriseOid: '1.3.6.1.4.1.14125' }] },
      [tpl('other', 'acme', 'acme'), tpl('eng', 'engenius', 'engenius')],
    );
    expect(r[0].descriptorId).toBe('eng');
    expect(r[0].totalScore).toBe(50);
    expect(r[0].matchDetails.sysObjectIdMatch).toBe(true);
  });
  it('scores zero for every template when nothing matches', () => {
    const r = scoreTemplates({ sysObjectID: '.1.3.6.1.4.1.9.1' }, [tpl('a', 'x', 'x'), tpl('b', 'y', 'y')]);
    expect(r.every((s) => s.totalScore === 0)).toBe(true);
  });
});

describe('REQ-03 sysDescr keywords from the template name', () => {
  const t = (id: string, screenName: string, updatedAt = '2026-01-01T00:00:00Z') =>
    ({ descriptorId: id, screenName, status: 'published', updatedAt, vendor: 'engenius', productFamily: 'SENAO MIB 1021', sectionCount: 1, objectCount: 1 }) as never;
  it('a UBR655 device finds the UBR655 template, not the UBR660 one', () => {
    const r = scoreTemplates({ sysDescr: 'UBR655 1.0.0-149 (Radio 1: CPE, 5 GHz PTMP)' },
      [t('660', 'UBR660_default_UI (backup 2026-11-26)'), t('655', 'UBR655 default UI (backup 2026-11-26)')]);
    expect(r[0].descriptorId).toBe('655');
    expect(r[0].totalScore).toBe(20);
    expect(r[1].totalScore).toBe(0);
  });
  it('generic words alone never match', () => {
    expect(scoreTemplates({ sysDescr: 'Single Radio default template' }, [t('x', 'Single Radio Template')])[0].totalScore).toBe(0);
  });
});

// Lab UBR655: two radios, objects under enterprise 14125
describe('scoreTemplates - radio count, OID tree and backups', () => {
  const device = { sysObjectID: '1.3.6.1.4.1.14125.123', sysDescr: 'Linux UBR655 4.4.60', radioCount: 2 };
  const t = (descriptorId: string, screenName: string, min: number, max: number, oid = '1.3.6.1.4.1.14125') =>
    makeDescriptor({ descriptorId, screenName, radios: { min, max }, oidEnterprise: oid });
  const all = [
    t('backup', 'UBR655 default UI (backup 2026-11-26)', 1, 2),
    t('old-tree', 'Dual Radio Template (52619)', 1, 2, '1.3.6.1.4.1.52619'),
    t('single', 'Single Radio', 1, 1),
    t('dual', 'Dual Radio Template', 1, 2),
  ];

  it('recommends the dual radio template of the device OID tree', () => {
    expect(scoreTemplates(device, all)[0].descriptorId).toBe('dual');
  });

  it('does not recommend a template from radio count alone', () => {
    const other = scoreTemplates({ sysObjectID: '1.3.6.1.4.1.9999', radioCount: 2 }, all);
    expect(other.every((s) => s.totalScore === 0)).toBe(true);
  });
});
