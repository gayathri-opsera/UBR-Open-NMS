import { apiClient } from './client';
import type {
  KpiParam, KpiSeries, KpiThreshold, Granularity, TimeRange,
  KpiOperationsSummaryRequest, KpiOperationsSummaryResponse,
  KpiDrilldownRequest, KpiDrilldownResponse,
  AvailabilitySummaryRequest, AvailabilitySummaryResponse,
} from './kpi.types';

export async function fetchDeviceKpi(
  deviceId: string,
  params: KpiParam[],
  granularity: Granularity,
  from: string,
  to: string,
): Promise<KpiSeries[]> {
  const res = await apiClient.get<{ metrics: Record<string, { avg: number; min: number; max: number }>; bucketStart: string; sampleCount: number }[]>(
    `/kpi/devices/${deviceId}/metrics`,
    { params: { metrics: params.join(','), granularity, from, to } },
  );
  return params.map((p) => ({
    deviceId,
    param: p,
    granularity,
    data: res.data.map((row) => ({
      bucketStart: row.bucketStart,
      avg: row.metrics?.[p]?.avg ?? 0,
      min: row.metrics?.[p]?.min ?? 0,
      max: row.metrics?.[p]?.max ?? 0,
      sampleCount: row.sampleCount,
    })),
  }));
}

export async function fetchThresholds(deviceId?: string): Promise<KpiThreshold[]> {
  const res = await apiClient.get<KpiThreshold[]>('/kpi/thresholds',
    deviceId ? { params: { deviceId } } : undefined);
  return res.data;
}

export async function createThreshold(threshold: Omit<KpiThreshold, 'id'>): Promise<KpiThreshold> {
  const res = await apiClient.post<KpiThreshold>('/kpi/thresholds', threshold);
  return res.data;
}

export async function updateThreshold(id: string, threshold: Partial<KpiThreshold>): Promise<KpiThreshold> {
  const res = await apiClient.put<KpiThreshold>(`/kpi/thresholds/${id}`, threshold);
  return res.data;
}

export async function deleteThreshold(id: string): Promise<void> {
  await apiClient.delete(`/kpi/thresholds/${id}`);
}

export async function downloadKpiExport(deviceId: string, params: KpiParam[], granularity: Granularity,
                                         from: string, to: string, format: 'csv' | 'xls'): Promise<void> {
  const res = await apiClient.get('/kpi/export', {
    params: { deviceId, metrics: params.join(','), granularity, from, to, format },
    responseType: 'blob',
  });
  const ext = format === 'xls' ? 'xlsx' : 'csv';
  const url = URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement('a');
  a.href = url;
  a.download = `kpi-${deviceId}.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Fetches the KPI operations summary for fleet-level health monitoring (WO-034).
 *
 * GET /api/v1/kpi/operations-summary
 * Accepts: timeRange, networkId, organizationId, deviceType, metricGroup
 * Returns: summaryCards, topImpactedDevices, trendSeries, staleData
 */
export async function fetchKpiOperationsSummary(
  req: KpiOperationsSummaryRequest = {},
): Promise<KpiOperationsSummaryResponse> {
  const params: Record<string, string> = {};
  if (req.timeRange)      params.timeRange      = req.timeRange;
  if (req.networkId)      params.networkId      = req.networkId;
  if (req.organizationId) params.organizationId = req.organizationId;
  if (req.deviceType)     params.deviceType     = req.deviceType;
  if (req.metricGroup)    params.metricGroup    = req.metricGroup;

  const res = await apiClient.get<KpiOperationsSummaryResponse>(
    '/kpi/operations-summary',
    { params },
  );
  return res.data;
}

/**
 * Fetches per-device KPI drilldown time-series data (WO-040).
 *
 * GET /api/v1/kpi/drilldown
 * Accepts: deviceId, serialNumber, networkId, organizationId, deviceType,
 *          discoveryParadigm, metricName, metricGroup, from, to, granularity
 * Returns: query, series, tableRows, supportedGranularities, units, generatedAt, staleData
 */
export async function fetchKpiDrilldown(
  req: KpiDrilldownRequest,
): Promise<KpiDrilldownResponse> {
  const params: Record<string, string> = {
    from:        req.from,
    to:          req.to,
    granularity: req.granularity,
  };
  if (req.deviceId)          params.deviceId          = req.deviceId;
  if (req.serialNumber)      params.serialNumber      = req.serialNumber;
  if (req.networkId)         params.networkId         = req.networkId;
  if (req.organizationId)    params.organizationId    = req.organizationId;
  if (req.deviceType)        params.deviceType        = req.deviceType;
  if (req.discoveryParadigm) params.discoveryParadigm = req.discoveryParadigm;
  if (req.metricName)        params.metricName        = req.metricName;
  if (req.metricGroup)       params.metricGroup       = req.metricGroup;

  const res = await apiClient.get<KpiDrilldownResponse>(
    '/kpi/drilldown',
    { params },
  );
  return res.data;
}

/**
 * Fetches per-device availability health summaries (WO-041).
 *
 * GET /api/v1/kpi/availability-summary (extended)
 * Returns: generatedAt and devices[] with state, reason, confidence, source
 */
export async function fetchDeviceAvailabilitySummary(
  req: AvailabilitySummaryRequest = {},
): Promise<AvailabilitySummaryResponse> {
  const params: Record<string, string> = {};
  if (req.deviceId)       params.deviceId       = req.deviceId;
  if (req.serialNumber)   params.serialNumber   = req.serialNumber;
  if (req.networkId)      params.networkId      = req.networkId;
  if (req.organizationId) params.organizationId = req.organizationId;
  if (req.deviceType)     params.deviceType     = req.deviceType;
  if (req.from)           params.from           = req.from;
  if (req.to)             params.to             = req.to;

  const res = await apiClient.get<AvailabilitySummaryResponse>(
    '/kpi/availability-summary/v2',
    { params },
  );
  return res.data;
}

// ── WO-008: Per-user global KPI preferences ───────────────────────────────────

export interface UserKpiPreferencesDto {
  userId:             string;
  pinnedMetrics:      KpiParam[];
  hiddenMetrics:      KpiParam[];
  defaultTimeRange:   TimeRange;
  defaultGranularity: 'DAILY' | '1HOUR' | '15MIN' | null;
  isDefault?:         boolean;
}

/** Fetch the current user's global KPI preferences (pinned/hidden metrics, default time range). */
export async function fetchUserKpiPreferences(): Promise<UserKpiPreferencesDto> {
  const res = await apiClient.get<UserKpiPreferencesDto>('/kpi/preferences');
  return res.data;
}

/** Update the current user's global KPI preferences. */
export async function updateUserKpiPreferences(
  patch: Partial<Omit<UserKpiPreferencesDto, 'userId' | 'isDefault'>>,
): Promise<UserKpiPreferencesDto> {
  const res = await apiClient.put<UserKpiPreferencesDto>('/kpi/preferences', patch);
  return res.data;
}

// ── WO-008: Per-device KPI metric selection ───────────────────────────────────

export interface DeviceKpiPreferenceDto {
  userId:          string;
  deviceId:        string;
  selectedMetrics: KpiParam[];
  updatedAt?:      string;
}

/**
 * Fetch the current user's selected KPI metrics for a specific device.
 * Returns { selectedMetrics: [] } when no preference exists.
 */
export async function fetchKpiPreferences(deviceId: string): Promise<DeviceKpiPreferenceDto> {
  const res = await apiClient.get<DeviceKpiPreferenceDto>(`/kpi/preferences/${encodeURIComponent(deviceId)}`);
  return res.data;
}

/**
 * Save the current user's selected KPI metrics for a specific device.
 * selectedMetrics must be a subset of KPI_PARAMS; length must not exceed kpi_max_per_device.
 */
export async function updateKpiPreferences(
  deviceId: string,
  selectedMetrics: KpiParam[],
): Promise<DeviceKpiPreferenceDto> {
  const res = await apiClient.put<DeviceKpiPreferenceDto>(
    `/kpi/preferences/${encodeURIComponent(deviceId)}`,
    { selectedMetrics },
  );
  return res.data;
}
