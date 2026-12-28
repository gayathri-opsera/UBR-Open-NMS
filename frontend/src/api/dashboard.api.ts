/**
 * dashboard.api.ts — WO-012 / WO-019
 *
 * API functions for Custom Dashboards.
 * Types are now defined in dashboard.types.ts (WO-019).
 *
 * Mounted backend route: /api/v1/dashboards (dashboards.stub.js)
 */

import { apiClient } from './client';
import type { TagFilter, ThresholdBands, Widget, Dashboard, DashboardScope } from './dashboard.types';

// Re-export types for backward compatibility with existing imports
export type { TagFilter, ThresholdBands, Widget, Dashboard, DashboardScope } from './dashboard.types';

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

  // WO-060: Lazy migration — convert legacy scope to tagFilters if none set
  let tagFilters: TagFilter[] = Array.isArray(d.tagFilters) ? (d.tagFilters as TagFilter[]) : [];
  const legacyScope = (d.scope as DashboardScope) ?? 'BOTH';
  if (tagFilters.length === 0 && d.scope && d.scope !== 'BOTH') {
    if (legacyScope === 'BTS') tagFilters = [{ category: 'type', value: 'BTS' }];
    else if (legacyScope === 'CPE') tagFilters = [{ category: 'type', value: 'CPE' }];
  }

  return {
    id:           String(d.id ?? d._id ?? ''),
    name:         String(d.name ?? ''),
    description:  String(d.description ?? ''),
    scope:        legacyScope,
    _legacyScope: d._legacyScope !== undefined ? String(d._legacyScope) : (d.scope ? String(d.scope) : undefined),
    tagFilters,
    widgets:      rawWidgets.map((w) => {
      const rawWeight = typeof w.weight === 'number' ? w.weight : (typeof w.span === 'number' ? (w.span as number) : 1);
      const clampedWeight = Math.min(4, Math.max(1, rawWeight)) as 1 | 2 | 3 | 4;
      return {
        ...w,
        title:      String(w.title ?? ''),
        chartType:  (w.chartType as Widget['chartType']) ?? 'number',
        dataSource: String(w.dataSource ?? ''),
        span:       typeof w.span === 'number' ? w.span : 1,
        // WO-012 / WO-019 extended fields — backward-compat defaults for pre-migration widgets
        weight:     clampedWeight,
        formula:    typeof w.formula === 'string' ? w.formula : '',
        thresholds: (w.thresholds ?? null) as ThresholdBands | null,
        grain:      (w.grain ?? null) as Widget['grain'],
        dateRange:  (w.dateRange ?? null) as string | null,
        layoutType: (w.layoutType as Widget['layoutType']) ?? 'chart',
        metricName: w.metricName ? String(w.metricName) : undefined,
        dataset:    w.dataset ? String(w.dataset) : undefined,
        tagFilters: Array.isArray(w.tagFilters) ? (w.tagFilters as TagFilter[]) : [],
        excludeUntagged: Boolean(w.excludeUntagged),
      } as Widget;
    }),
    isDefault:  Boolean(d.isDefault),
    isShared:   Boolean(d.isShared),
    filters:    (d.filters as Record<string, unknown>) ?? {},
    createdBy:  d.createdBy !== undefined ? String(d.createdBy) : undefined,
    createdAt:  d.createdAt !== undefined ? String(d.createdAt) : undefined,
    updatedAt:  String(d.updatedAt ?? new Date().toISOString()),
  };
}

// Keep old name as alias for compat
export const fromApi = dashboardFromApi;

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
