/**
 * dashboard.types.test.ts — WO-019
 *
 * Verifies the structural invariants of the dashboard type constants.
 */
import { describe, it, expect } from 'vitest';
import { NMS_MEASURES } from '../dashboard.types';
import type { ThresholdBands, Widget } from '../dashboard.types';

describe('NMS_MEASURES', () => {
  it('has exactly 21 entries', () => {
    expect(NMS_MEASURES).toHaveLength(21);
  });

  it('contains the required standard metrics', () => {
    const required = [
      'cpu_utilization', 'memory_utilization', 'throughput_ul', 'throughput_dl',
      'rssi', 'snr', 'channel_utilization', 'connected_clients', 'tx_power',
      'retry_rate', 'temperature', 'availability_pct', 'uptime_hours',
      'downtime_events', 'active_alarms', 'critical_alarms', 'alarm_rate',
      'mttr_hours', 'total_devices', 'online_devices', 'offline_devices',
    ];
    for (const m of required) {
      expect(NMS_MEASURES).toContain(m);
    }
  });

  it('has no duplicate entries', () => {
    const unique = new Set(NMS_MEASURES);
    expect(unique.size).toBe(NMS_MEASURES.length);
  });
});

describe('ThresholdBands', () => {
  it('can be constructed with min/max per band and lowerIsBetter', () => {
    const bands: ThresholdBands = {
      excellent:        { min: 0,  max: 50  },
      good:             { min: 50, max: 75  },
      needsImprovement: { min: 75, max: 100 },
      lowerIsBetter: false,
    };
    expect(bands.excellent.min).toBe(0);
    expect(bands.excellent.max).toBe(50);
    expect(bands.good.min).toBe(50);
    expect(bands.needsImprovement.max).toBe(100);
    expect(bands.lowerIsBetter).toBe(false);
  });

  it('supports lowerIsBetter=true for metrics like latency', () => {
    const bands: ThresholdBands = {
      excellent:        { min: 0,   max: 10  },
      good:             { min: 10,  max: 50  },
      needsImprovement: { min: 50,  max: 999 },
      lowerIsBetter: true,
    };
    expect(bands.lowerIsBetter).toBe(true);
  });
});

describe('Widget weight', () => {
  it('accepts weight values 1 through 4', () => {
    const weights: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];
    for (const w of weights) {
      const widget: Partial<Widget> = { weight: w, formula: '', thresholds: null, grain: null, dateRange: null, layoutType: 'chart' };
      expect(widget.weight).toBe(w);
    }
  });
});
