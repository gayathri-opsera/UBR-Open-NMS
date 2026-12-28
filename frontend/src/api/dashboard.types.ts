/**
 * dashboard.types.ts — WO-019
 *
 * Canonical type definitions for Custom Dashboards.
 * Extracted from dashboard.api.ts so they can be imported by pages/components
 * without pulling in the axios client.
 */

// ── Tag filters ───────────────────────────────────────────────────────────────

/**
 * Tag-based scope filter stored per dashboard.
 * category is the tag key (e.g. 'type', 'site', 'region').
 * value is the tag value (e.g. 'BTS', 'CPE', 'MH01').
 */
export interface TagFilter {
  category: string;
  value: string;
}

// ── Threshold bands ───────────────────────────────────────────────────────────

/**
 * WO-019: Threshold bands for a widget metric with min/max per band.
 * Used by the dashboard studio panel to colour-code KPI values.
 */
export interface ThresholdBands {
  excellent:        { min: number; max: number };
  good:             { min: number; max: number };
  needsImprovement: { min: number; max: number };
  /** If true, lower values are better (e.g. latency, error rate). */
  lowerIsBetter: boolean;
}

// ── Widget ────────────────────────────────────────────────────────────────────

/**
 * WO-019: Extended Widget type with all studio-panel fields.
 */
export interface Widget {
  id?: string;
  title: string;
  chartType: 'number' | 'line' | 'bar' | 'pie' | 'alarm_list';
  dataSource: string;
  /** Legacy layout width — 1 or 2 columns. */
  span?: number;
  /** Grid weight (1–4 columns). Default: 1. */
  weight: 1 | 2 | 3 | 4;
  /** Optional metric identifier (from NMS_MEASURES). */
  metricName?: string;
  /** Data set / source name override. */
  dataset?: string;
  /** Time granularity for this widget. null = inherit from dashboard default. */
  grain: '15min' | 'daily' | 'weekly' | null;
  /** Date range override for this widget. null = inherit from dashboard default. */
  dateRange: string | null;
  /** Layout type controlling rendering mode. */
  layoutType: 'single_value' | 'table' | 'chart';
  /** Optional formula string for computed metrics. '' = use raw dataSource value. */
  formula: string;
  /** Threshold bands for colour-coded display. null = not configured. */
  thresholds: ThresholdBands | null;
  /** Tag filters scoped to this widget (subset of dashboard filters). */
  tagFilters?: TagFilter[];
  /** WO-034: When true, exclude devices with incomplete tagging from widget counts. */
  excludeUntagged?: boolean;
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

/** Legacy dashboard scope values — preserved for backward compatibility. */
export type DashboardScope = 'BTS' | 'CPE' | 'BOTH';

/**
 * WO-019: Full Dashboard interface.
 */
export interface Dashboard {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  updatedAt: string;
  /** Tag-based scope filters. Empty array = all devices (equivalent to legacy 'BOTH'). */
  tagFilters: TagFilter[];
  /** WO-012: Original legacy scope preserved for rollback safety. */
  _legacyScope?: string;
  widgets: Widget[];
  // Backward-compat fields
  scope?: DashboardScope;
  isShared?: boolean;
  filters?: Record<string, unknown>;
  createdBy?: string;
  createdAt?: string;
}

// ── NMS Measures ─────────────────────────────────────────────────────────────

/**
 * WO-019: Canonical set of 21 NMS metric names.
 * Used by the formula builder chips and metric selector dropdowns.
 */
export const NMS_MEASURES = [
  'cpu_utilization',
  'memory_utilization',
  'throughput_ul',
  'throughput_dl',
  'rssi',
  'snr',
  'channel_utilization',
  'connected_clients',
  'tx_power',
  'retry_rate',
  'temperature',
  'availability_pct',
  'uptime_hours',
  'downtime_events',
  'active_alarms',
  'critical_alarms',
  'alarm_rate',
  'mttr_hours',
  'total_devices',
  'online_devices',
  'offline_devices',
] as const;

export type NmsMeasure = typeof NMS_MEASURES[number];
