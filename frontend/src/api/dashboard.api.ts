/**
 * dashboard.api.ts — WO-012
 *
 * TypeScript interfaces and API functions for Custom Dashboards.
 * Covers the extended data model introduced in WO-005 (tagFilters) and
 * WO-012 (widget extensions: weight, formula, thresholds, grain, dateRange).
 *
 * Mounted backend route: /api/v1/dashboards (dashboards.stub.js)
 */

import { apiClient } from './client';

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * WO-005/WO-012: Tag-based scope filter stored per dashboard.
 * category is the tag key (e.g. 'type', 'site', 'region').
 * value is the tag value (e.g. 'BTS', 'CPE', 'MH01').
 */
export interface TagFilter {
  category: string;
  value: string;
}

/**
 * WO-012: Threshold bands for a widget metric.
 * Used by the dashboard studio panel to colour-code KPI values.
 */
export interface ThresholdBands {
  excellent: number;
  good: number;
  needsImprovement: number;
  /** If true, lower values are better (e.g. latency, error rate). */
  lowerIsBetter: boolean;
}

/** Legacy dashboard scope values — preserved for backward compatibility. */
export type DashboardScope = 'BTS' | 'CPE' | 'BOTH';

/**
 * WO-012: Extended Widget type.
 * Adds weight, formula, thresholds, grain, dateRange alongside existing span/chartType.
 */
export interface Widget {
  id?: string;
  title: string;
  chartType: 'number' | 'line' | 'bar' | 'pie' | 'alarm_list';
  dataSource: string;
  /** Legacy layout width — 1 or 2 columns. Superseded by weight for new dashboards. */
  span?: number;
  /**
   * WO-012: Grid weight (1–4 columns). Migrated from span on existing widgets.
   * Default: 1.
   */
  weight: number;
  /**
   * WO-012: Optional formula string for computed metrics.
   * Empty string means no formula — use raw dataSource value.
   * Example: "(cpu_user + cpu_system) / 2"
   */
  formula: string;
  /**
   * WO-012: Threshold bands for colour-coded display.
   * null = no thresholds configured.
   */
  thresholds: ThresholdBands | null;
  /**
   * WO-012: Time granularity override for this widget.
   * null = inherit from dashboard default.
   */
  grain: 'hourly' | 'daily' | 'weekly' | null;
  /**
   * WO-012: Date range override for this widget.
   * null = inherit from dashboard default.
   */
  dateRange: string | null;
}

/**
 * WO-005/WO-012: Full Dashboard interface including tag filters and extended widget fields.
 */
export interface Dashboard {
  id: string;
  name: string;
  description: string;
  /**
   * Legacy scope — preserved as _legacyScope in MongoDB after migration.
   * Prefer tagFilters for new dashboards.
   */
  scope: DashboardScope;
  /** WO-012: Original scope preserved for rollback safety. */
  _legacyScope?: string;
  /**
   * WO-005/WO-012: Canonical tag-based scope filters.
   * Empty array = all devices (equivalent to legacy 'BOTH').
   */
  tagFilters: TagFilter[];
  widgets: Widget[];
  isDefault: boolean;
  isShared?: boolean;
  filters?: Record<string, unknown>;
  createdBy?: string;
  createdAt?: string;
  updatedAt: string;
}

/** Payload for creating a new dashboard. */
export interface CreateDashboardDto {
  name: string;
  description?: string;
  scope?: DashboardScope;
  tagFilters?: TagFilter[];
  widgets?: Partial<Widget>[];
  isDefault?: boolean;
  isShared?: boolean;
  filters?: Record<string, unknown>;
}

/** Payload for updating an existing dashboard. */
export type UpdateDashboardDto = Partial<CreateDashboardDto>;

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Normalises a raw API response object into a fully-typed Dashboard.
 * Provides safe defaults for all WO-012 extended fields so pre-migration
 * documents (without weight/formula/etc.) still render correctly.
 */
export function dashboardFromApi(d: Record<string, unknown>): Dashboard {
  const rawWidgets = Array.isArray(d.widgets) ? (d.widgets as Record<string, unknown>[]) : [];
  return {
    id:           String(d.id ?? d._id ?? ''),
    name:         String(d.name ?? ''),
    description:  String(d.description ?? ''),
    scope:        (d.scope as DashboardScope) ?? 'BOTH',
    _legacyScope: d._legacyScope !== undefined ? String(d._legacyScope) : undefined,
    tagFilters:   Array.isArray(d.tagFilters) ? (d.tagFilters as TagFilter[]) : [],
    widgets:      rawWidgets.map((w) => ({
      ...w,
      title:      String(w.title ?? ''),
      chartType:  (w.chartType as Widget['chartType']) ?? 'number',
      dataSource: String(w.dataSource ?? ''),
      span:       typeof w.span === 'number' ? w.span : 1,
      // WO-012 extended fields — backward-compat defaults for pre-migration widgets
      weight:     typeof w.weight === 'number' ? w.weight : (typeof w.span === 'number' ? (w.span as number) : 1),
      formula:    typeof w.formula === 'string' ? w.formula : '',
      thresholds: (w.thresholds ?? null) as ThresholdBands | null,
      grain:      (w.grain ?? null) as Widget['grain'],
      dateRange:  (w.dateRange ?? null) as string | null,
    } as Widget)),
    isDefault:  Boolean(d.isDefault),
    isShared:   Boolean(d.isShared),
    filters:    (d.filters as Record<string, unknown>) ?? {},
    createdBy:  d.createdBy !== undefined ? String(d.createdBy) : undefined,
    createdAt:  d.createdAt !== undefined ? String(d.createdAt) : undefined,
    updatedAt:  String(d.updatedAt ?? new Date().toISOString()),
  };
}

// ── API functions ─────────────────────────────────────────────────────────────

/** Fetch all dashboards visible to the current user. */
export async function fetchDashboards(): Promise<Dashboard[]> {
  const res = await apiClient.get<Record<string, unknown>[]>('/dashboards');
  return res.data.map(dashboardFromApi);
}

/** Fetch a single dashboard by ID. */
export async function fetchDashboard(id: string): Promise<Dashboard> {
  const res = await apiClient.get<Record<string, unknown>>(`/dashboards/${id}`);
  return dashboardFromApi(res.data);
}

/** Create a new dashboard. */
export async function createDashboard(payload: CreateDashboardDto): Promise<Dashboard> {
  const res = await apiClient.post<Record<string, unknown>>('/dashboards', payload);
  return dashboardFromApi(res.data);
}

/** Update an existing dashboard. */
export async function updateDashboard(id: string, payload: UpdateDashboardDto): Promise<Dashboard> {
  const res = await apiClient.put<Record<string, unknown>>(`/dashboards/${id}`, payload);
  return dashboardFromApi(res.data);
}

/** Delete a dashboard by ID. */
export async function deleteDashboard(id: string): Promise<void> {
  await apiClient.delete(`/dashboards/${id}`);
}
