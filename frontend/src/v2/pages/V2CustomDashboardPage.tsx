/**
 * Configurable Dashboard Builder — NMS-DB-01 / NMS-DB-02 / NMS-DB-03
 *
 * Features:
 *  - Dashboard management table (list all dashboards, set default, delete)
 *  - Add/Edit dashboard dialog with BTS/CPE scope selection
 *  - 5 widget types: KPI Number, Line, Bar, Pie, Alarm List
 *  - Per-widget BTS/CPE scope toggle
 *  - Global filters: Circle, Network, Firmware
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { computeDashboardStats, type DeviceLike, type AlarmLike } from '../utils/dashboardStats';
import { WidgetStudioPanel } from '../components/dashboard/WidgetStudioPanel';

// ── Types ─────────────────────────────────────────────────────────────────────

type DashboardScope = 'BTS' | 'CPE' | 'BOTH';
type ChartType = 'numeric' | 'line' | 'bar' | 'pie' | 'alarm';
type DataSource =
  | 'total_devices'   | 'online_devices'  | 'offline_devices'
  | 'active_alarms'   | 'critical_alarms' | 'alarm_rate'
  | 'device_availability' | 'throughput_trend' | 'cpu_utilization'
  | 'alarm_severity'  | 'devices_by_model'| 'devices_by_type'
  | 'alarm_list';

interface Widget {
  id: string;
  title: string;
  chartType: ChartType;
  dataSource: DataSource;
  /** Legacy layout width — 1 or 2 columns. Superseded by weight. */
  span: 1 | 2;
  /**
   * WO-012: Grid weight (1–4 columns). Migrated from span.
   * Default: 1.
   */
  weight: number;
  /** WO-012: Optional formula string for computed metrics. '' = use raw dataSource. */
  formula: string;
  /** WO-012: Threshold bands for colour-coded display. null = not configured. */
  thresholds: { excellent: number; good: number; needsImprovement: number; lowerIsBetter: boolean } | null;
  /** WO-012: Time granularity override. null = inherit dashboard default. */
  grain: 'hourly' | 'daily' | 'weekly' | null;
  /** WO-012: Date range override. null = inherit dashboard default. */
  dateRange: string | null;
  /** REQ-06: Layout type chosen in the studio Layout tab. */
  layoutType?: string;
  /** REQ-06: KPI / measure name. */
  metricName?: string;
  /** REQ-06: Dataset name. */
  dataset?: string;
  /** REQ-05: Per-widget tag filters. */
  tagFilters?: TagFilter[];
  /** REQ-04: Exclude devices lacking a location tag from counts. */
  excludeUntagged?: boolean;
  /** REQ-06: Table-layout column definitions. */
  tableColumns?: unknown[];
}

/**
 * WO-005/WO-012: Tag-based scope filter stored per dashboard.
 * category is the tag key (e.g. 'type', 'site', 'region').
 */
interface TagFilter {
  /** Tag category / key (e.g. "type", "site", "region"). */
  category: string;
  /** Tag value to match (e.g. "BTS", "CPE", "MH01"). */
  value: string;
}

interface Dashboard {
  id: string;
  name: string;
  description: string;
  /** Legacy scope field — preserved for backward compat; prefer tagFilters for new dashboards. */
  scope: DashboardScope;
  /** WO-012: Original scope preserved in MongoDB for rollback safety. */
  _legacyScope?: string;
  /**
   * WO-005/WO-012: Canonical tag-based scope filters. Empty array = all devices.
   * Filters are ANDed: a device must match ALL filters to appear in this dashboard.
   */
  tagFilters: TagFilter[];
  widgets: Widget[];
  isDefault: boolean;
  updatedAt: string;
  filters: { circle?: string; network?: string; firmware?: string };
}

// ── Seed data ─────────────────────────────────────────────────────────────────

// No pre-seeded dashboards — users create their own via "+ New Dashboard"
const DEFAULT_DASHBOARDS: Dashboard[] = [];

// ── Mock / live data ──────────────────────────────────────────────────────────

interface Stats { [key: string]: number }

const DAILY_AVAIL = Array.from({ length: 7 }, (_, i) => {
  const d = new Date(Date.now() - (6 - i) * 86_400_000);
  return { label: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }), value: 9 + Math.floor(Math.random() * 3) };
});

const THROUGHPUT = Array.from({ length: 7 }, (_, i) => {
  const d = new Date(Date.now() - (6 - i) * 86_400_000);
  return { label: d.toLocaleDateString('en', { month: 'short', day: 'numeric' }), value: 150 + Math.floor(Math.random() * 80) };
});

const ALARM_SEV_DATA = [
  { label: 'Critical', value: 3,  color: '#ef4444' },
  { label: 'Major',    value: 7,  color: '#f97316' },
  { label: 'Minor',    value: 12, color: '#f59e0b' },
  { label: 'Warning',  value: 18, color: '#3b82f6' },
];

const MODEL_DATA = [
  { label: 'A60', value: 10, color: '#3b82f6' },
  { label: 'A61', value: 8,  color: '#22c55e' },
  { label: 'IDU', value: 4,  color: '#f59e0b' },
];

const MOCK_ALARMS = [
  { id: 'a1', device: 'BTS-MH-001', severity: 'CRITICAL', message: 'Link down — upstream port failure', time: '2 min ago' },
  { id: 'a2', device: 'CPE-PUN-042', severity: 'MAJOR',    message: 'High CPU utilization (>90%)', time: '5 min ago' },
  { id: 'a3', device: 'BTS-BLR-007', severity: 'MINOR',   message: 'Packet loss >5% on eth0', time: '12 min ago' },
  { id: 'a4', device: 'CPE-DEL-118', severity: 'WARNING',  message: 'Signal RSSI below threshold', time: '18 min ago' },
];

const SEV_COLOR: Record<string, string> = { CRITICAL: '#ef4444', MAJOR: '#f97316', MINOR: '#f59e0b', WARNING: '#3b82f6' };
const SCOPE_COLOR: Record<DashboardScope, string> = { BTS: '#3b82f6', CPE: '#22c55e', BOTH: '#a855f7' };

// ── Widget renderer components ────────────────────────────────────────────────

function NumericWidget({ widget, stats, dashScope }: { widget: Widget; stats: Stats; dashScope: DashboardScope }) {
  // Pick the right stat key based on dashboard scope
  const scopedKey = (base: string) => {
    if (dashScope === 'BTS') return `bts_${base}`;
    if (dashScope === 'CPE') return `cpe_${base}`;
    return base;
  };

  const defaults: Record<DataSource, number> = {
    total_devices: 0, online_devices: 0, offline_devices: 0,
    active_alarms: 0, critical_alarms: 0, alarm_rate: 0,
    device_availability: 0, throughput_trend: 0, cpu_utilization: 0,
    alarm_severity: 0, devices_by_model: 0, devices_by_type: 0, alarm_list: 0,
  };

  // Try scoped key first, fallback to base key, then default
  const val = stats[scopedKey(widget.dataSource)]
    ?? stats[widget.dataSource]
    ?? defaults[widget.dataSource]
    ?? 0;

  const isAlarm  = widget.dataSource === 'active_alarms' || widget.dataSource === 'critical_alarms';
  const isOff    = widget.dataSource === 'offline_devices';
  const color    = isAlarm && val > 0 ? '#fca5a5' : isOff && val > 0 ? '#fdba74' : '#86efac';

  const onlineKey  = dashScope === 'BTS' ? 'bts_online_devices' : dashScope === 'CPE' ? 'cpe_online_devices' : 'online_devices';
  const subtitle = widget.dataSource === 'total_devices'
    ? `${Math.round(((stats[onlineKey] ?? stats['online_devices'] ?? 0) / Math.max(val, 1)) * 100)}% online`
    : widget.dataSource === 'device_availability' ? `${val}% avg`
    : '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 8 }}>
      <div style={{ color, fontSize: 56, fontWeight: 800, lineHeight: 1, fontFamily: 'monospace' }}>{val}</div>
      {subtitle && <div style={{ color: '#86efac', fontSize: 12 }}>{subtitle}</div>}
    </div>
  );
}

function LineWidget({ data }: { data: { label: string; value: number }[] }) {
  const max = Math.max(...data.map((d) => d.value));
  const W = 340; const H = 120;
  const pts = data.map((d, i) => ({
    x: (i / (data.length - 1)) * (W - 30) + 15,
    y: H - 20 - ((d.value / (max + 10)) * (H - 30)),
  }));
  const pathD  = `M ${pts.map((p) => `${p.x},${p.y}`).join(' L ')}`;
  const fillD  = `${pathD} L ${pts[pts.length - 1].x},${H - 20} L ${pts[0].x},${H - 20} Z`;
  return (
    <svg width={W} height={H} style={{ display: 'block', overflow: 'visible' }}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <line key={f} x1={15} y1={H - 20 - f * (H - 30)} x2={W - 15} y2={H - 20 - f * (H - 30)}
          stroke="var(--vf-border-subtle)" strokeWidth={1} />
      ))}
      <path d={fillD} fill="rgba(59,130,246,0.10)" />
      <path d={pathD} fill="none" stroke="#3b82f6" strokeWidth={2} />
      {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={3} fill="#3b82f6" />)}
      {data.filter((_, i) => i % 2 === 0).map((d) => {
        const idx = data.indexOf(d);
        return (
          <text key={idx} x={(idx / (data.length - 1)) * (W - 30) + 15} y={H - 4}
            fill="var(--vf-text-muted)" fontSize={9} textAnchor="middle">{d.label}</text>
        );
      })}
    </svg>
  );
}

function PieWidget() {
  const total = ALARM_SEV_DATA.reduce((s, d) => s + d.value, 0);
  const CX = 70; const CY = 70; const R = 55;
  let startAngle = -Math.PI / 2;
  const slices = ALARM_SEV_DATA.map((d) => {
    const angle = (d.value / total) * 2 * Math.PI;
    const endAngle = startAngle + angle;
    const x1 = CX + R * Math.cos(startAngle); const y1 = CY + R * Math.sin(startAngle);
    const x2 = CX + R * Math.cos(endAngle);   const y2 = CY + R * Math.sin(endAngle);
    const large = angle > Math.PI ? 1 : 0;
    const path = `M ${CX},${CY} L ${x1},${y1} A ${R},${R} 0 ${large} 1 ${x2},${y2} Z`;
    startAngle = endAngle;
    return { ...d, path };
  });
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', width: '100%' }}>
      <svg width={140} height={140} style={{ flexShrink: 0 }}>
        {slices.map((s) => <path key={s.label} d={s.path} fill={s.color} fillOpacity={0.85} stroke="var(--vf-surface)" strokeWidth={2} />)}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {ALARM_SEV_DATA.map((d) => (
          <div key={d.label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: d.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--vf-text-secondary)', fontSize: 12 }}>{d.label}</span>
            <span style={{ color: d.color, fontSize: 12, fontWeight: 700, marginLeft: 'auto' }}>{d.value}</span>
          </div>
        ))}
        <div style={{ color: 'var(--vf-text-muted)', fontSize: 11, marginTop: 4 }}>Total: {total}</div>
      </div>
    </div>
  );
}

function BarWidget() {
  const max = Math.max(...MODEL_DATA.map((d) => d.value));
  const W = 300; const BAR_H = 22; const GAP = 8; const LABEL_W = 110;
  return (
    <svg width={W} height={MODEL_DATA.length * (BAR_H + GAP)} style={{ display: 'block', overflow: 'visible' }}>
      {MODEL_DATA.map((d, i) => {
        const bw = Math.max((d.value / max) * (W - LABEL_W - 40), 4);
        const y  = i * (BAR_H + GAP);
        return (
          <g key={d.label}>
            <text x={LABEL_W - 6} y={y + BAR_H / 2 + 4} textAnchor="end" fill="var(--vf-text-muted)" fontSize={11}>{d.label}</text>
            <rect x={LABEL_W} y={y} width={bw} height={BAR_H} fill={d.color} rx={3} fillOpacity={0.85} />
            <text x={LABEL_W + bw + 6} y={y + BAR_H / 2 + 4} fill={d.color} fontSize={12} fontWeight={700}>{d.value}</text>
          </g>
        );
      })}
    </svg>
  );
}

function AlarmWidget() {
  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
      {MOCK_ALARMS.map((a) => (
        <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', background: 'var(--vf-elevated)', borderRadius: 6, borderLeft: `3px solid ${SEV_COLOR[a.severity]}` }}>
          <span style={{ color: SEV_COLOR[a.severity], fontWeight: 700, fontSize: 10, minWidth: 60 }}>{a.severity}</span>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <div style={{ color: 'var(--vf-text-primary)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.device}</div>
            <div style={{ color: 'var(--vf-text-muted)', fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.message}</div>
          </div>
          <span style={{ color: 'var(--vf-text-dim)', fontSize: 10, flexShrink: 0 }}>{a.time}</span>
        </div>
      ))}
    </div>
  );
}

// ── WidgetCard ─────────────────────────────────────────────────────────────────

function WidgetCard({ widget, stats, dashScope, onRemove, onResize }: {
  widget: Widget; stats: Stats; dashScope: DashboardScope;
  onRemove(): void; onResize(): void;
}) {
  const typeIcon: Record<ChartType, string> = { numeric: '🔢', line: '📈', bar: '📊', pie: '🥧', alarm: '🔔' };
  const scopeColor = SCOPE_COLOR[dashScope];
  // WO-040: Use weight (1–4) for CSS grid column span, fall back to span
  const colSpan = Math.min(4, Math.max(1, (widget as unknown as Record<string,number>).weight ?? widget.span ?? 1));

  return (
    <div style={{
      gridColumn: `span ${colSpan}`,
      background: 'var(--vf-surface)',
      border: '1px solid var(--vf-border-subtle)',
      borderRadius: 10,
      padding: 16,
      minHeight: 200,
      display: 'flex',
      flexDirection: 'column',
      position: 'relative' as const,
    }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div>
          <div style={{ color: 'var(--vf-text-primary)', fontWeight: 600, fontSize: 13 }}>{widget.title}</div>
          <div style={{ display: 'flex', gap: 4, marginTop: 4, alignItems: 'center' }}>
            <span style={{ background: 'var(--vf-elevated)', border: '1px solid var(--vf-border-subtle)', color: 'var(--vf-text-muted)', padding: '1px 6px', borderRadius: 3, fontSize: 9, fontWeight: 600 }}>
              {typeIcon[widget.chartType]} {widget.chartType.toUpperCase()}
            </span>
            {/* Dashboard scope badge (read-only, inherits from dashboard) */}
            <span style={{ background: `${scopeColor}22`, border: `1px solid ${scopeColor}`, color: scopeColor, padding: '1px 6px', borderRadius: 3, fontSize: 9, fontWeight: 700 }}>
              {dashScope}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button onClick={onResize} title={widget.span === 1 ? 'Expand' : 'Shrink'}
            style={{ background: 'none', border: 'none', color: 'var(--vf-text-muted)', cursor: 'pointer', fontSize: 12, padding: '2px 4px' }}>
            {widget.span === 1 ? '⇔' : '↩'}
          </button>
          <button onClick={onRemove}
            style={{ background: 'none', border: 'none', color: 'var(--vf-text-dim)', cursor: 'pointer', fontSize: 14, padding: '2px 4px' }}>×</button>
        </div>
      </div>

      {/* Body */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 140 }}>
        {widget.chartType === 'numeric' && <NumericWidget widget={widget} stats={stats} dashScope={dashScope} />}
        {widget.chartType === 'line'    && <LineWidget data={widget.dataSource === 'throughput_trend' ? THROUGHPUT : DAILY_AVAIL} />}
        {widget.chartType === 'pie'     && <PieWidget />}
        {widget.chartType === 'bar'     && <BarWidget />}
        {widget.chartType === 'alarm'   && <AlarmWidget />}
      </div>
    </div>
  );
}

// ── Add Widget Dialog ─────────────────────────────────────────────────────────

const DATA_SOURCES: { value: DataSource; label: string; types: ChartType[] }[] = [
  { value: 'total_devices',       label: 'Total Managed Devices',    types: ['numeric'] },
  { value: 'online_devices',      label: 'Online Devices',           types: ['numeric'] },
  { value: 'offline_devices',     label: 'Offline Devices',          types: ['numeric'] },
  { value: 'active_alarms',       label: 'Active Alarms Count',      types: ['numeric'] },
  { value: 'critical_alarms',     label: 'Critical Alarms Count',    types: ['numeric'] },
  { value: 'device_availability', label: 'Device Availability',      types: ['line', 'numeric'] },
  { value: 'throughput_trend',    label: 'Throughput Trend',         types: ['line'] },
  { value: 'cpu_utilization',     label: 'CPU Utilization',          types: ['line', 'numeric'] },
  { value: 'alarm_severity',      label: 'Alarm Severity Breakdown', types: ['pie'] },
  { value: 'devices_by_model',    label: 'Devices by Model',         types: ['bar', 'pie'] },
  { value: 'devices_by_type',     label: 'Devices by Type',          types: ['bar', 'pie'] },
  { value: 'alarm_list',          label: 'Live Alarm Feed',          types: ['alarm'] },
];

const CHART_ICONS: Record<ChartType, string> = { numeric: '🔢', line: '📈', bar: '📊', pie: '🥧', alarm: '🔔' };

function AddWidgetDialog({ dashScope, onAddMany, onClose }: {
  dashScope: DashboardScope;
  onAddMany(widgets: Omit<Widget, 'id'>[]): void;
  onClose(): void;
}) {
  // selected: map from DataSource → chosen ChartType
  const [selected, setSelected] = useState<Map<DataSource, ChartType>>(new Map());

  const toggle = (ds: DataSource) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(ds)) {
        next.delete(ds);
      } else {
        const info = DATA_SOURCES.find((d) => d.value === ds)!;
        next.set(ds, info.types[0]);
      }
      return next;
    });
  };

  const setChartTypeFor = (ds: DataSource, ct: ChartType) => {
    setSelected((prev) => new Map(prev).set(ds, ct));
  };

  const handleAdd = () => {
    if (selected.size === 0) return;
    const widgets: Omit<Widget, 'id'>[] = [];
    selected.forEach((chartType, dataSource) => {
      const label = DATA_SOURCES.find((d) => d.value === dataSource)?.label ?? dataSource;
      widgets.push({ title: label, chartType, dataSource, span: 1, weight: 1, formula: '', thresholds: null, grain: null, dateRange: null });
    });
    onAddMany(widgets);
  };

  const scopeLabel = dashScope === 'BTS' ? 'BTS devices only' : dashScope === 'CPE' ? 'CPE devices only' : 'All devices (BTS + CPE)';
  const scopeColor = SCOPE_COLOR[dashScope];

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 12, padding: 28, width: 560, maxHeight: '85vh', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>

        {/* Header */}
        <div style={{ marginBottom: 6 }}>
          <div style={{ color: 'var(--vf-text-primary)', fontWeight: 700, fontSize: 17 }}>Add Widgets</div>
          <div style={{ color: 'var(--vf-text-muted)', fontSize: 13, marginTop: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
            Select one or more widgets to add. Data scope:
            <span style={{ background: `${scopeColor}22`, border: `1px solid ${scopeColor}`, color: scopeColor, padding: '1px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700 }}>{dashScope}</span>
            <span style={{ fontSize: 11, color: 'var(--vf-text-dim)' }}>({scopeLabel})</span>
          </div>
        </div>

        {/* Widget grid — scrollable */}
        <div style={{ flex: 1, overflowY: 'auto', marginTop: 16, marginBottom: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {DATA_SOURCES.map((ds) => {
              const isSelected = selected.has(ds.value);
              const chosenType = selected.get(ds.value) ?? ds.types[0];
              return (
                <div key={ds.value}
                  onClick={() => toggle(ds.value)}
                  style={{
                    background: isSelected ? 'var(--vf-accent-subtle)' : 'var(--vf-elevated)',
                    border: `1px solid ${isSelected ? 'var(--vf-accent)' : 'var(--vf-border-subtle)'}`,
                    borderRadius: 8, padding: '12px 14px', cursor: 'pointer',
                    transition: 'all 0.15s', userSelect: 'none' as const,
                  }}>

                  {/* Checkbox + label row */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: isSelected ? 10 : 0 }}>
                    <div style={{
                      width: 16, height: 16, borderRadius: 4, flexShrink: 0,
                      border: `2px solid ${isSelected ? 'var(--vf-accent)' : 'var(--vf-border-default)'}`,
                      background: isSelected ? 'var(--vf-accent)' : 'transparent',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {isSelected && <span style={{ color: '#fff', fontSize: 10, lineHeight: 1, fontWeight: 900 }}>✓</span>}
                    </div>
                    <div>
                      <div style={{ color: 'var(--vf-text-primary)', fontSize: 12, fontWeight: 600 }}>{ds.label}</div>
                      <div style={{ color: 'var(--vf-text-muted)', fontSize: 10, marginTop: 2 }}>
                        {ds.types.map((t) => `${CHART_ICONS[t]} ${t}`).join('  ·  ')}
                      </div>
                    </div>
                  </div>

                  {/* Chart type selector — only shown when selected */}
                  {isSelected && ds.types.length > 1 && (
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' as const }} onClick={(e) => e.stopPropagation()}>
                      {ds.types.map((t) => (
                        <button key={t} onClick={(e) => { e.stopPropagation(); setChartTypeFor(ds.value, t); }}
                          style={{
                            background: chosenType === t ? 'var(--vf-accent)' : 'var(--vf-surface)',
                            border: `1px solid ${chosenType === t ? 'var(--vf-accent)' : 'var(--vf-border-default)'}`,
                            color: chosenType === t ? '#fff' : 'var(--vf-text-secondary)',
                            padding: '3px 10px', borderRadius: 4, cursor: 'pointer', fontSize: 11, fontWeight: 600,
                          }}>
                          {CHART_ICONS[t]} {t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--vf-border-subtle)', paddingTop: 16 }}>
          <span style={{ color: 'var(--vf-text-muted)', fontSize: 12 }}>
            {selected.size === 0 ? 'No widgets selected' : `${selected.size} widget${selected.size > 1 ? 's' : ''} selected`}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={onClose}
              style={{ background: 'none', border: '1px solid var(--vf-border-strong)', color: 'var(--vf-text-secondary)', padding: '9px 18px', borderRadius: 5, cursor: 'pointer', fontSize: 13 }}>
              Cancel
            </button>
            <button onClick={handleAdd} disabled={selected.size === 0}
              style={{ background: selected.size > 0 ? 'var(--vf-accent)' : 'var(--vf-elevated)', border: 'none', color: selected.size > 0 ? '#fff' : 'var(--vf-text-dim)', padding: '9px 22px', borderRadius: 5, cursor: selected.size > 0 ? 'pointer' : 'not-allowed', fontSize: 13, fontWeight: 600, opacity: selected.size > 0 ? 1 : 0.5 }}>
              Add {selected.size > 0 ? `${selected.size} ` : ''}Widget{selected.size !== 1 ? 's' : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Dashboard Dialog (Create / Edit) ─────────────────────────────────────────

function DashboardDialog({ initial, existingNames, onSave, onClose }: {
  initial?: Dashboard;
  existingNames: string[];
  onSave(data: { name: string; description: string; scope: DashboardScope; tagFilters: TagFilter[] }): void;
  onClose(): void;
}) {
  const [name, setName]             = useState(initial?.name ?? '');
  const [desc, setDesc]             = useState(initial?.description ?? '');
  const [scope, setScope]           = useState<DashboardScope>(initial?.scope ?? 'BOTH');
  // REQ-05: start from existing tagFilters or one empty row to prompt the user
  const [tagFilters, setTagFilters] = useState<TagFilter[]>(
    initial?.tagFilters?.length ? initial.tagFilters : [{ category: '', value: '' }]
  );

  const trimmed = name.trim();
  // Unique name check: ignore current dashboard when editing
  const isDuplicate = existingNames
    .filter((n) => !initial || n !== initial.name)
    .some((n) => n.toLowerCase() === trimmed.toLowerCase());

  // REQ-05: at least one tag filter must be filled in
  const validFilters = tagFilters.filter((tf) => tf.category.trim() && tf.value.trim());
  const noTagsError  = validFilters.length === 0;
  const canSave      = trimmed.length > 0 && !isDuplicate && !noTagsError;

  const inp: React.CSSProperties = {
    background: 'var(--vf-input-bg)', border: '1px solid var(--vf-border-default)',
    borderRadius: 4, color: 'var(--vf-text-primary)', padding: '8px 12px', fontSize: 13, width: '100%', boxSizing: 'border-box' as const,
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 12, padding: 28, width: 460, boxShadow: '0 24px 64px rgba(0,0,0,0.5)' }}>
        <div style={{ color: 'var(--vf-text-primary)', fontWeight: 700, fontSize: 17, marginBottom: 18 }}>
          {initial ? 'Edit Dashboard' : 'Create New Dashboard'}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 22 }}>

          <div>
            <label style={{ color: 'var(--vf-text-muted)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 5 }}>Dashboard Name *</label>
            <input
              style={{ ...inp, borderColor: isDuplicate ? 'var(--vf-danger)' : 'var(--vf-border-default)' }}
              value={name} onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My NOC View" />
            {isDuplicate && (
              <div style={{ color: 'var(--vf-danger)', fontSize: 11, marginTop: 4 }}>
                ⚠ A dashboard named "{trimmed}" already exists. Choose a unique name.
              </div>
            )}
          </div>

          <div>
            <label style={{ color: 'var(--vf-text-muted)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 5 }}>Description</label>
            <textarea style={{ ...inp, minHeight: 70, resize: 'vertical' as const }} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Brief description of this dashboard's purpose…" />
          </div>

          {/* REQ-05: Tag filter builder — replaces single scope dropdown.
              At least one filled tag is required before the dashboard can be saved. */}
          <div>
            <label style={{ color: 'var(--vf-text-muted)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', marginBottom: 5 }}>
              Tag Filters *{' '}
              <span style={{ fontWeight: 400, textTransform: 'none', fontSize: 10, color: 'var(--vf-text-dim)' }}>
                (required — location tags listed first)
              </span>
            </label>
            <div style={{ fontSize: 10, color: 'var(--vf-text-dim)', marginBottom: 6 }}>
              Location (primary): city, circle, site, state, country · Device type: type · Network: network
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {tagFilters.map((tf, idx) => (
                <div key={idx} style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  {(() => {
                    const KNOWN = ['city', 'circle', 'site', 'state', 'country', 'type', 'network'];
                    const isCustom = tf.category !== '' && !KNOWN.includes(tf.category.toLowerCase());
                    const set = (category: string) => setTagFilters(tagFilters.map((f, i) => i === idx ? { ...f, category } : f));
                    return (
                      <>
                        <select
                          aria-label="Tag category"
                          value={isCustom ? '__custom' : tf.category.toLowerCase()}
                          onChange={(e) => set(e.target.value === '__custom' ? 'custom' : e.target.value)}
                          style={{ flex: 1, ...inp, padding: '6px 8px', fontSize: 12 }}
                        >
                          <option value="">Select category…</option>
                          <optgroup label="Location (primary)">
                            {['city', 'circle', 'site', 'state', 'country'].map((k) => <option key={k} value={k}>{k}</option>)}
                          </optgroup>
                          <optgroup label="Device type"><option value="type">type</option></optgroup>
                          <optgroup label="Network"><option value="network">network</option></optgroup>
                          <optgroup label="Custom"><option value="__custom">custom key…</option></optgroup>
                        </select>
                        {isCustom && (
                          <input type="text" aria-label="Custom tag key" placeholder="key" value={tf.category === 'custom' ? '' : tf.category}
                            onChange={(e) => set(e.target.value.trim() || 'custom')} style={{ width: 90, ...inp, padding: '6px 8px', fontSize: 12 }} />
                        )}
                      </>
                    );
                  })()}
                  <input
                    type="text"
                    placeholder="value (e.g. Mumbai)"
                    value={tf.value}
                    onChange={(e) => {
                      const next = tagFilters.map((f, i) => i === idx ? { ...f, value: e.target.value } : f);
                      setTagFilters(next);
                    }}
                    style={{ flex: 1, ...inp, padding: '6px 8px', fontSize: 12 }}
                  />
                  <button
                    type="button"
                    onClick={() => setTagFilters(tagFilters.filter((_, i) => i !== idx))}
                    style={{ background: 'none', border: 'none', color: 'var(--vf-danger)', cursor: 'pointer', fontSize: 15, padding: '2px 4px' }}
                    title="Remove filter"
                  >×</button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setTagFilters([...tagFilters, { category: '', value: '' }])}
                style={{ fontSize: 11, padding: '3px 10px', borderRadius: 5, background: 'var(--vf-accent-subtle)', color: 'var(--vf-accent)', border: '1px solid rgba(99,102,241,0.3)', cursor: 'pointer', fontWeight: 600, alignSelf: 'flex-start' }}
              >
                + Add Filter
              </button>
            </div>
            {noTagsError && (
              <div style={{ color: 'var(--vf-danger)', fontSize: 11, marginTop: 4 }}>
                ⚠ At least one tag filter (category + value) is required.
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose}
            style={{ background: 'none', border: '1px solid var(--vf-border-strong)', color: 'var(--vf-text-secondary)', padding: '9px 18px', borderRadius: 5, cursor: 'pointer', fontSize: 13 }}>
            Cancel
          </button>
          <button
            onClick={() => canSave && onSave({ name: trimmed, description: desc, scope, tagFilters: validFilters })}
            disabled={!canSave}
            title={noTagsError ? 'Add at least one tag filter to continue' : ''}
            style={{ background: 'var(--vf-accent)', border: 'none', color: '#fff', padding: '9px 22px', borderRadius: 5, cursor: canSave ? 'pointer' : 'not-allowed', fontSize: 13, fontWeight: 600, opacity: canSave ? 1 : 0.5 }}>
            {initial ? 'Save Changes' : 'Create Dashboard'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Dashboard View (active dashboard with widgets) ────────────────────────────

function DashboardView({ dash, stats, excludedCount, onBack, onUpdate, onSave }: {
  dash: Dashboard;
  stats: Stats;
  /** REQ-04: devices in scope that are left out of the counts because they have no location tag. */
  excludedCount: number;
  onBack(): void;
  onUpdate(d: Dashboard): void;
  onSave(): void;
}) {
  const [showAddWidget, setShowAddWidget] = useState(false);
  const [saved, setSaved] = useState(false);
  // WO-038: Widget studio panel state
  const [selectedWidgetForStudio, setSelectedWidgetForStudio] = useState<string | null>(null);

  // Live scope toggle — updates dash.scope and immediately re-renders all widgets
  const handleScopeChange = (s: DashboardScope) => onUpdate({ ...dash, scope: s });

  const handleAddWidgets = (newWidgets: Omit<Widget, 'id'>[]) => {
    const stamped = newWidgets.map((w, i) => ({
      ...w,
      id: `w-${Date.now()}-${i}`,
      // WO-019: defaults for new fields
      weight:     (w as unknown as Record<string,number>).weight ?? w.span ?? 1,
      formula:    (w as unknown as Record<string,string>).formula ?? '',
      thresholds: (w as unknown as Record<string,null>).thresholds ?? null,
      grain:      (w as unknown as Record<string,null>).grain ?? null,
      dateRange:  (w as unknown as Record<string,null>).dateRange ?? null,
      layoutType: (w as unknown as Record<string,string>).layoutType ?? 'chart',
    }));
    onUpdate({ ...dash, widgets: [...dash.widgets, ...stamped] });
    setShowAddWidget(false);
  };

  const handleRemove = (id: string) => {
    onUpdate({ ...dash, widgets: dash.widgets.filter((w) => w.id !== id) });
    if (selectedWidgetForStudio === id) setSelectedWidgetForStudio(null);
  };

  const handleResize = (id: string) => onUpdate({
    ...dash,
    // WO-040: Cycle weight 1→2→3→4→1
    widgets: dash.widgets.map((w) => {
      if (w.id !== id) return w;
      const curWeight = (w as unknown as Record<string,number>).weight ?? w.span ?? 1;
      const nextWeight = curWeight >= 4 ? 1 : curWeight + 1;
      return { ...w, weight: nextWeight, span: nextWeight } as Widget;
    }),
  });

  const handleSaveClick = () => {
    onSave();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div>
      {/* Sub-header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, flexWrap: 'wrap' as const }}>
        <button onClick={onBack}
          style={{ background: 'none', border: 'none', color: 'var(--vf-text-muted)', cursor: 'pointer', fontSize: 13, display: 'flex', alignItems: 'center', gap: 4, padding: 0 }}>
          ← All Dashboards
        </button>
        <span style={{ color: 'var(--vf-border-subtle)' }}>|</span>
        <span style={{ color: 'var(--vf-text-primary)', fontWeight: 700, fontSize: 16 }}>{dash.name}</span>
        {dash.isDefault && (
          <span style={{ background: 'var(--vf-success-bg)', border: '1px solid var(--vf-success)', color: 'var(--vf-success)', padding: '2px 7px', borderRadius: 3, fontSize: 10, fontWeight: 700 }}>DEFAULT</span>
        )}
        {/* REQ-05: Active tag filter badges shown in the dashboard header */}
        {(dash.tagFilters ?? []).filter((tf) => tf.category && tf.value).length > 0 && (
          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 10, color: 'var(--vf-text-muted)', marginRight: 2 }}>Filters:</span>
            {(dash.tagFilters ?? []).filter((tf) => tf.category && tf.value).map((tf, i) => (
              <span key={i} style={{
                fontSize: 10, padding: '2px 7px', borderRadius: 10, fontWeight: 600,
                background: 'rgba(99,102,241,0.12)', color: 'var(--vf-accent)',
                border: '1px solid rgba(99,102,241,0.3)',
              }}>
                {tf.category}:{tf.value}
              </span>
            ))}
          </div>
        )}
        {/* Live scope switcher — clicking immediately updates all widget values */}
        <div style={{ display: 'flex', gap: 5, alignItems: 'center', marginLeft: 8 }}>
          <span style={{ color: 'var(--vf-text-dim)', fontSize: 11 }}>Scope:</span>
          {(['BTS', 'CPE', 'BOTH'] as DashboardScope[]).map((s) => {
            const c = SCOPE_COLOR[s];
            const active = dash.scope === s;
            return (
              <button key={s} onClick={() => handleScopeChange(s)}
                title={s === 'BTS' ? 'Show BTS device data' : s === 'CPE' ? 'Show CPE device data' : 'Show all devices'}
                style={{
                  background: active ? `${c}33` : 'var(--vf-elevated)',
                  border: `1px solid ${active ? c : 'var(--vf-border-subtle)'}`,
                  color: active ? c : 'var(--vf-text-secondary)',
                  padding: '3px 10px', borderRadius: 12, cursor: 'pointer',
                  fontSize: 11, fontWeight: 700, transition: 'all 0.15s',
                }}>
                {s}
              </button>
            );
          })}
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button onClick={handleSaveClick}
            style={{
              background: saved ? 'var(--vf-success-bg)' : 'var(--vf-elevated)',
              border: `1px solid ${saved ? 'var(--vf-success)' : 'var(--vf-border-strong)'}`,
              color: saved ? 'var(--vf-success)' : 'var(--vf-text-secondary)',
              padding: '7px 16px', borderRadius: 4, cursor: 'pointer', fontSize: 13, fontWeight: 600,
              transition: 'all 0.2s',
            }}>
            {saved ? '✓ Saved' : '💾 Save Dashboard'}
          </button>
          <button onClick={() => setShowAddWidget(true)}
            style={{ background: 'var(--vf-accent)', border: 'none', color: '#fff', padding: '7px 16px', borderRadius: 4, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
            + Add Widget
          </button>
        </div>
      </div>

      {/* REQ-04: untagged devices are never counted — say how many are left out, and link to them */}
      {excludedCount > 0 && (
        <div data-testid="untagged-exclusion-note" style={{ marginBottom: 12, fontSize: 12, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>⚠</span>
          <span>
            {excludedCount} device{excludedCount === 1 ? ' is' : 's are'} excluded from these counts because {excludedCount === 1 ? 'it has' : 'they have'} no location tag.{' '}
            <a href="/v2/devices?taggingIncomplete=true" style={{ color: '#60a5fa', textDecoration: 'underline' }}>
              View untagged devices
            </a>
          </span>
        </div>
      )}

      {/* WO-051: Tag filter builder (replaces scope dropdown) */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--vf-text-muted)', marginBottom: 6 }}>
          Tag Filters
          <span style={{ marginLeft: 8, fontWeight: 400, textTransform: 'none', fontSize: 10, color: 'var(--vf-text-dim)' }}>
            e.g. category: type, value: BTS
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(dash.tagFilters ?? []).map((tf, idx) => (
            <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                type="text"
                placeholder="category (e.g. type)"
                value={tf.category}
                onChange={(e) => {
                  const next = dash.tagFilters.map((f, i) => i === idx ? { ...f, category: e.target.value } : f);
                  onUpdate({ ...dash, tagFilters: next });
                }}
                style={{ flex: 1, padding: '5px 8px', borderRadius: 5, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-surface)', color: 'var(--vf-text-primary)', fontSize: 12 }}
              />
              <input
                type="text"
                placeholder="value (e.g. BTS)"
                value={tf.value}
                onChange={(e) => {
                  const next = dash.tagFilters.map((f, i) => i === idx ? { ...f, value: e.target.value } : f);
                  onUpdate({ ...dash, tagFilters: next });
                }}
                style={{ flex: 1, padding: '5px 8px', borderRadius: 5, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-surface)', color: 'var(--vf-text-primary)', fontSize: 12 }}
              />
              <button
                onClick={() => onUpdate({ ...dash, tagFilters: dash.tagFilters.filter((_, i) => i !== idx) })}
                style={{ background: 'none', border: 'none', color: 'var(--vf-danger)', cursor: 'pointer', fontSize: 14, padding: '2px 4px', lineHeight: 1 }}
                title="Remove filter"
              >×</button>
            </div>
          ))}
          <button
            onClick={() => onUpdate({ ...dash, tagFilters: [...(dash.tagFilters ?? []), { category: '', value: '' }] })}
            style={{ fontSize: 11, padding: '4px 10px', borderRadius: 5, background: 'var(--vf-accent-subtle)', color: 'var(--vf-accent)', border: '1px solid rgba(99,102,241,0.3)', cursor: 'pointer', fontWeight: 600, alignSelf: 'flex-start' }}
          >
            + Add Filter
          </button>
        </div>
      </div>

      {/* Widget grid — WO-040: use widget.weight for CSS grid column span */}
      {dash.widgets.length === 0 ? (
        <div style={{ background: 'var(--vf-surface)', border: '2px dashed var(--vf-border-subtle)', borderRadius: 12, padding: 60, textAlign: 'center' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📊</div>
          <div style={{ color: 'var(--vf-text-primary)', fontWeight: 600, fontSize: 16, marginBottom: 6 }}>Empty Dashboard</div>
          <div style={{ color: 'var(--vf-text-muted)', fontSize: 13, marginBottom: 20 }}>Click "+ Add Widget" to add your first widget to this dashboard.</div>
          <button onClick={() => setShowAddWidget(true)}
            style={{ background: 'var(--vf-accent)', border: 'none', color: '#fff', padding: '9px 22px', borderRadius: 4, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
            + Add First Widget
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 14 }}>
          {dash.widgets.map((w) => {
            // WO-040: Use weight (1-4) for CSS grid column span
            const colSpan = Math.min(4, Math.max(1, w.weight ?? w.span ?? 1));
            // WO-055 / REQ-06: table layout with multi-level grouping
            if ((w as unknown as Record<string,string>).layoutType === 'table') {
              // Build column definitions from tableColumns if present, otherwise use defaults
              type TC = { id: string; label: string; measure?: string; groupLevel: number };
              const rawCols = (w as unknown as Record<string, unknown>).tableColumns as TC[] | undefined;
              const cols: TC[] = rawCols?.length
                ? rawCols
                : [
                    { id: 'grp1', label: 'Location',    measure: undefined,       groupLevel: 1 },
                    { id: 'grp2', label: 'Device Type', measure: undefined,       groupLevel: 2 },
                    { id: 'dev',  label: 'Device',      measure: undefined,       groupLevel: 0 },
                    { id: 'val',  label: w.metricName ?? 'Value', measure: w.metricName, groupLevel: 0 },
                    { id: 'band', label: 'Band',        measure: undefined,       groupLevel: 0 },
                  ];
              // Sort so group-level columns appear first (ascending groupLevel)
              const sortedCols = [...cols].sort((a, b) => {
                if (a.groupLevel === b.groupLevel) return 0;
                if (a.groupLevel === 0) return 1;
                if (b.groupLevel === 0) return -1;
                return a.groupLevel - b.groupLevel;
              });
              const groupCols = sortedCols.filter((c) => c.groupLevel > 0);
              const dataCols  = sortedCols.filter((c) => c.groupLevel === 0);
              return (
                <div key={w.id} style={{ gridColumn: `span ${colSpan}`, background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 10, padding: 16 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>{w.title}</span>
                    <button onClick={() => handleRemove(w.id!)} style={{ background: 'none', border: 'none', color: 'var(--vf-text-dim)', cursor: 'pointer', fontSize: 14, padding: '2px 4px' }}>×</button>
                  </div>
                  {groupCols.length > 0 && (
                    <div style={{ fontSize: 10, color: 'var(--vf-text-dim)', marginBottom: 6 }}>
                      Grouped by: {groupCols.map((c) => c.label).join(' → ')}
                    </div>
                  )}
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr>
                        {sortedCols.map((c) => (
                          <th key={c.id} style={{
                            padding: '6px 8px', textAlign: 'left', fontSize: 10, fontWeight: 700,
                            textTransform: 'uppercase', color: c.groupLevel > 0 ? 'var(--vf-accent)' : 'var(--vf-text-muted)',
                            borderBottom: '1px solid var(--vf-border-subtle)',
                            paddingLeft: c.groupLevel > 0 ? (c.groupLevel - 1) * 12 + 8 : 8,
                          }}>
                            {c.label}
                            {c.groupLevel > 0 && <span style={{ marginLeft: 3, fontSize: 8, opacity: 0.6 }}>L{c.groupLevel}</span>}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td colSpan={sortedCols.length} style={{ padding: '12px 8px', textAlign: 'center', color: 'var(--vf-text-muted)', fontSize: 11 }}>
                          No data available
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            }
            return (
              <div key={w.id} style={{ gridColumn: `span ${colSpan}` }}>
                <WidgetCard widget={w} stats={stats} dashScope={dash.scope}
                  onRemove={() => handleRemove(w.id!)}
                  onResize={() => handleResize(w.id!)}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* WO-038: Widget Studio Panel for editing selected widget */}
      {selectedWidgetForStudio && (
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, color: 'var(--vf-text-primary)' }}>
            🎛 Widget Studio — {dash.widgets.find((w) => w.id === selectedWidgetForStudio)?.title ?? 'Editing Widget'}
            <button onClick={() => setSelectedWidgetForStudio(null)} style={{ marginLeft: 10, background: 'none', border: 'none', color: 'var(--vf-text-muted)', cursor: 'pointer', fontSize: 12 }}>Close</button>
          </div>
          <WidgetStudioPanel
            widget={(dash.widgets.find((w) => w.id === selectedWidgetForStudio) ?? {}) as unknown as Parameters<typeof WidgetStudioPanel>[0]['widget']}
            onChange={(patch) => {
              onUpdate({ ...dash, widgets: dash.widgets.map((w) => w.id === selectedWidgetForStudio ? { ...w, ...patch } : w) as Widget[] });
            }}
          />
        </div>
      )}

      {showAddWidget && <AddWidgetDialog dashScope={dash.scope} onAddMany={handleAddWidgets} onClose={() => setShowAddWidget(false)} />}
    </div>
  );
}

// ── Persistence helpers ───────────────────────────────────────────────────────
// Dashboards are stored in MongoDB via the API so they are available on every
// browser and device.  localStorage is used only as a fast read-through cache
// so the UI never flickers while the fetch resolves.

const STORAGE_KEY = 'v2_custom_dashboards_v2';

/** Sync the local cache so the dashboard tab bar (V2DashboardPage) stays fresh */
function cacheLocally(dashboards: Dashboard[]): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(dashboards)); } catch { /* ignore */ }
}

/** Load from cache for immediate render while the API fetch is in-flight */
function loadFromCache(): Dashboard[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Dashboard[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch { /* ignore */ }
  return DEFAULT_DASHBOARDS;
}

/** Map an API response document → Dashboard shape (id may come as _id or id) */
function fromApi(d: Record<string, unknown>): Dashboard {
  const rawWidgets = Array.isArray(d.widgets) ? (d.widgets as Record<string, unknown>[]) : [];
  return {
    id:           String(d.id ?? d._id ?? ''),
    name:         String(d.name ?? ''),
    description:  String(d.description ?? ''),
    scope:        (d.scope as Dashboard['scope']) ?? 'BOTH',
    // WO-012: preserve _legacyScope if present in API response
    _legacyScope: d._legacyScope !== undefined ? String(d._legacyScope) : undefined,
    // WO-005/WO-012/WO-060: tagFilters — canonical scoping field.
    // WO-060: Lazy migration — if no tagFilters but legacy scope exists, migrate client-side.
    tagFilters: (() => {
      if (Array.isArray(d.tagFilters) && (d.tagFilters as unknown[]).length > 0) {
        return d.tagFilters as TagFilter[];
      }
      const legacyScope = d.scope as string;
      if (legacyScope === 'BTS')  return [{ category: 'type', value: 'BTS' }] as TagFilter[];
      if (legacyScope === 'CPE')  return [{ category: 'type', value: 'CPE' }] as TagFilter[];
      return [];
    })(),
    // WO-012/WO-019: map widgets with extended fields — backward-compat defaults for pre-migration docs
    widgets: rawWidgets.map((w) => ({
      id:         String(w.id ?? ''),
      title:      String(w.title ?? ''),
      chartType:  (w.chartType as Widget['chartType']) ?? 'numeric',
      dataSource: String(w.dataSource ?? '') as DataSource,
      span:       (typeof w.span === 'number' ? w.span : 1) as 1 | 2,
      weight:     typeof w.weight === 'number' ? w.weight : (typeof w.span === 'number' ? (w.span as number) : 1),
      formula:    typeof w.formula === 'string' ? w.formula : '',
      thresholds: (w.thresholds ?? null) as Widget['thresholds'],
      grain:      (w.grain ?? null) as Widget['grain'],
      dateRange:  (w.dateRange ?? null) as string | null,
      layoutType: (w.layoutType as string) ?? 'chart',
      metricName: w.metricName ? String(w.metricName) : undefined,
      dataset:    w.dataset ? String(w.dataset) : undefined,
      tagFilters: Array.isArray(w.tagFilters) ? (w.tagFilters as TagFilter[]) : [],
      excludeUntagged: Boolean(w.excludeUntagged),
    })),
    isDefault:  Boolean(d.isDefault),
    updatedAt:  String(d.updatedAt ?? new Date().toISOString()),
    filters:    (d.filters as Dashboard['filters']) ?? {},
  };
}

// ── Main Page: Dashboard Management Table ─────────────────────────────────────

export default function V2CustomDashboardPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // ?d=2 → legacy slot (Dashboard 2/3); ?view={id} → direct custom dashboard open
  const dashSlot   = Number(searchParams.get('d')) || null;
  const viewDashId = searchParams.get('view') || null;

  // Initialise from cache for instant render; API fetch will overwrite shortly
  const [dashboards, setDashboards]         = useState<Dashboard[]>(loadFromCache);
  const [activeDashId, setActiveDashId]     = useState<string | null>(null);
  const [showCreateDialog, setShowCreate]   = useState(false);
  const [editDash, setEditDash]             = useState<Dashboard | null>(null);
  const [confirmDelete, setConfirmDelete]   = useState<string | null>(null);
  const [rawDevices, setRawDevices]         = useState<DeviceLike[]>([]);
  const [rawAlarms, setRawAlarms]           = useState<AlarmLike[]>([]);
  const [saveMsg, setSaveMsg]               = useState<string | null>(null);
  const [circleFilter, setCircleFilter]     = useState('');
  const [networkFilter, setNetworkFilter]   = useState('');
  const [firmwareFilter, setFirmwareFilter] = useState('');
  const hasFetched    = useRef(false);
  const slotHandled   = useRef(false);
  const apiFetched    = useRef(false);

  // ── Fetch dashboards from API on mount ──────────────────────────────────────
  useEffect(() => {
    if (apiFetched.current) return;
    apiFetched.current = true;
    apiClient.get('/dashboards').then((res) => {
      const list = (Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[];
      const mapped = list.map(fromApi);
      setDashboards(mapped);
      cacheLocally(mapped);
    }).catch(() => {
      // API unavailable — keep cache; do not clear dashboards
    });
  }, []);

  // ?view={id} — direct open from dashboard tab bar
  useEffect(() => {
    if (!viewDashId || dashboards.length === 0) return;
    const match = dashboards.find((d) => d.id === viewDashId);
    if (match) setActiveDashId(match.id);
  }, [viewDashId, dashboards]);

  // Legacy ?d=2/3 slot handling
  useEffect(() => {
    if (!dashSlot || slotHandled.current || dashboards.length === 0) return;
    slotHandled.current = true;
    const slotName = `Dashboard ${dashSlot}`;
    const match = dashboards.find((d) => d.name.toLowerCase().includes(slotName.toLowerCase()));
    if (match) {
      setActiveDashId(match.id);
    } else {
      const payload = {
        name: slotName,
        description: `Auto-created for ${slotName} tab. Click + Add Widget to populate.`,
        scope: 'BOTH' as DashboardScope,
        tagFilters: [] as TagFilter[],
        widgets: [],
        isDefault: false,
        filters: {},
      };
      apiClient.post('/dashboards', payload).then((res) => {
        const newDash = fromApi(res.data as Record<string, unknown>);
        const next = [...dashboards, newDash];
        setDashboards(next);
        cacheLocally(next);
        setActiveDashId(newDash.id);
      }).catch(() => {
        // Fallback: local-only
        const newDash: Dashboard = { id: `dash-slot-${dashSlot}-${Date.now()}`, ...payload, updatedAt: new Date().toISOString() };
        const next = [...dashboards, newDash];
        setDashboards(next);
        cacheLocally(next);
        setActiveDashId(newDash.id);
      });
    }
  }, [dashSlot, dashboards]);

  useEffect(() => {
    if (hasFetched.current) return;
    hasFetched.current = true;
    Promise.all([
      apiClient.get('/devices?limit=500').catch(() => ({ data: [] })),
      apiClient.get('/alarms?status=ACTIVE&limit=500').catch(() => ({ data: [] })),
    ]).then(([devRes, alRes]) => {
      const rawDevs = devRes.data as unknown;
      const devs = Array.isArray(rawDevs)
        ? rawDevs
        : (((rawDevs as Record<string, unknown>)?.devices ?? (rawDevs as Record<string, unknown>)?.content ?? []) as unknown[]);
      setRawDevices(devs as DeviceLike[]);
      setRawAlarms((Array.isArray(alRes.data) ? alRes.data : []) as AlarmLike[]);
    });
  }, []);

  const activeDash = dashboards.find((d) => d.id === activeDashId) ?? null;
  // REQ-05: counts follow the active dashboard's tag filters (ANDed); REQ-04: untagged devices are left out and reported.
  const scoped = useMemo(
    () => computeDashboardStats(rawDevices, rawAlarms, activeDash?.tagFilters ?? []),
    [rawDevices, rawAlarms, activeDash?.tagFilters],
  );
  const stats: Stats = scoped.stats;

  const showToast = (msg: string) => {
    setSaveMsg(msg);
    setTimeout(() => setSaveMsg(null), 2500);
  };

  // WO-005: include tagFilters (may be [] from the dialog — backend accepts it)
  const handleCreate = (data: { name: string; description: string; scope: DashboardScope; tagFilters?: TagFilter[] }) => {
    apiClient.post('/dashboards', { ...data, tagFilters: data.tagFilters ?? [], widgets: [], isDefault: false, filters: {} })
      .then((res) => {
        const newDash = fromApi(res.data as Record<string, unknown>);
        const next = [...dashboards, newDash];
        setDashboards(next);
        cacheLocally(next);
        setActiveDashId(newDash.id);
        setShowCreate(false);
        showToast(`✓ Dashboard "${data.name}" created`);
      })
      .catch(() => showToast('✗ Failed to create dashboard'));
  };

  const handleEdit = (data: { name: string; description: string; scope: DashboardScope }) => {
    if (!editDash) return;
    apiClient.put(`/dashboards/${editDash.id}`, data)
      .then((res) => {
        const updated = fromApi(res.data as Record<string, unknown>);
        const next = dashboards.map((d) => d.id === editDash.id ? updated : d);
        setDashboards(next);
        cacheLocally(next);
        setEditDash(null);
        showToast(`✓ Dashboard "${data.name}" saved`);
      })
      .catch(() => showToast('✗ Failed to save dashboard'));
  };

  const handleSetDefault = (id: string) => {
    const name = dashboards.find((d) => d.id === id)?.name ?? '';
    apiClient.put(`/dashboards/${id}`, { isDefault: true })
      .then(() => {
        const next = dashboards.map((d) => ({ ...d, isDefault: d.id === id }));
        setDashboards(next);
        cacheLocally(next);
        showToast(`✓ "${name}" set as default`);
      })
      .catch(() => showToast('✗ Failed to set default'));
  };

  const handleDelete = (id: string) => {
    const name = dashboards.find((d) => d.id === id)?.name ?? '';
    apiClient.delete(`/dashboards/${id}`)
      .then(() => {
        const next = dashboards.filter((d) => d.id !== id);
        setDashboards(next);
        cacheLocally(next);
        if (activeDashId === id) setActiveDashId(null);
        setConfirmDelete(null);
        showToast(`✓ Dashboard "${name}" deleted`);
      })
      .catch(() => showToast('✗ Failed to delete dashboard'));
  };

  const handleUpdateDash = (updated: Dashboard) => {
    // Optimistic local update; persist widgets/scope change to DB
    const next = dashboards.map((d) => d.id === updated.id ? { ...updated, updatedAt: new Date().toISOString() } : d);
    setDashboards(next);
    cacheLocally(next);
    apiClient.put(`/dashboards/${updated.id}`, {
      widgets: updated.widgets,
      scope:   updated.scope,
      filters: updated.filters,
    }).catch(() => { /* best-effort — local state already updated */ });
  };

  const hasFilters = circleFilter || networkFilter || firmwareFilter;

  // ── Active Dashboard view ────────────────────────────────────────────────────
  if (activeDash) {
    return (
      <div>
        {/* Save toast */}
        {saveMsg && (
          <div style={{ position: 'fixed', bottom: 24, right: 24, background: 'var(--vf-success-bg)', border: '1px solid var(--vf-success)', color: 'var(--vf-success)', padding: '10px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 2000, boxShadow: 'var(--vf-shadow-high)' }}>
            {saveMsg}
          </div>
        )}

        {/* Tab bar matching main dashboard */}
        <TabBar activeSlot={dashSlot} navigate={navigate} onBack={() => setActiveDashId(null)} dashName={activeDash.name} />
        <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '10px 16px', marginBottom: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' as const }}>
          <span style={{ color: 'var(--vf-text-muted)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', marginRight: 6 }}>Filters:</span>
          {['Delhi', 'Mumbai', 'Chennai', 'Bangalore'].map((c) => (
            <button key={c} onClick={() => setCircleFilter(circleFilter === c ? '' : c)}
              style={{ background: circleFilter === c ? 'var(--vf-accent-subtle)' : 'var(--vf-elevated)', border: `1px solid ${circleFilter === c ? 'var(--vf-accent)' : 'var(--vf-border-subtle)'}`, color: circleFilter === c ? 'var(--vf-accent)' : 'var(--vf-text-secondary)', padding: '3px 10px', borderRadius: 12, fontSize: 11, cursor: 'pointer', fontWeight: circleFilter === c ? 700 : 400 }}>
              {c}
            </button>
          ))}
          <span style={{ color: 'var(--vf-border-subtle)' }}>|</span>
          <select value={firmwareFilter} onChange={(e) => setFirmwareFilter(e.target.value)}
            style={{ background: 'var(--vf-input-bg)', border: '1px solid var(--vf-border-default)', borderRadius: 4, color: 'var(--vf-text-secondary)', padding: '3px 8px', fontSize: 11, cursor: 'pointer' }}>
            <option value="">All Firmware</option>
            {['2.1.0', '2.1.2', '2.1.4', '2.2.0'].map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          {hasFilters && (
            <button onClick={() => { setCircleFilter(''); setNetworkFilter(''); setFirmwareFilter(''); }}
              style={{ background: 'none', border: '1px solid var(--vf-border-strong)', color: 'var(--vf-text-muted)', padding: '3px 10px', borderRadius: 12, cursor: 'pointer', fontSize: 11 }}>
              ✕ Clear
            </button>
          )}
          {hasFilters && (
            <span style={{ color: 'var(--vf-accent)', fontSize: 11, fontWeight: 600 }}>
              {circleFilter && `Circle: ${circleFilter}`}{firmwareFilter && ` · FW: ${firmwareFilter}`}
            </span>
          )}
        </div>

        <DashboardView
          dash={activeDash}
          stats={stats}
          excludedCount={scoped.excluded}
          onBack={() => setActiveDashId(null)}
          onUpdate={handleUpdateDash}
          onSave={() => {
            apiClient.put(`/dashboards/${activeDash.id}`, {
              widgets: activeDash.widgets,
              scope:   activeDash.scope,
              tagFilters: activeDash.tagFilters,
              filters: activeDash.filters,
            }).then(() => {
              cacheLocally(dashboards);
              showToast(`✓ "${activeDash.name}" saved`);
            }).catch(() => showToast('✗ Save failed'));
          }}
        />
      </div>
    );
  }

  // ── Dashboard Management Table ───────────────────────────────────────────────
  return (
    <div>
      {/* Save toast */}
      {saveMsg && (
        <div style={{ position: 'fixed', bottom: 24, right: 24, background: 'var(--vf-success-bg)', border: '1px solid var(--vf-success)', color: 'var(--vf-success)', padding: '10px 20px', borderRadius: 8, fontSize: 13, fontWeight: 600, zIndex: 2000, boxShadow: 'var(--vf-shadow-high)' }}>
          {saveMsg}
        </div>
      )}

      {/* Tab bar */}
      <TabBar activeSlot={dashSlot} navigate={navigate} onBack={null} dashName={null} />

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h2 style={{ color: 'var(--vf-text-primary)', margin: 0, fontSize: 20 }}>
            My Dashboards
            <span style={{ color: 'var(--vf-text-muted)', fontSize: 12, fontWeight: 400, marginLeft: 12 }}>NMS-DB-01 / DB-02 / DB-03</span>
          </h2>
          <div style={{ color: 'var(--vf-text-muted)', fontSize: 13, marginTop: 3 }}>
            Configurable dashboards for BTS and CPE performance monitoring.
          </div>
        </div>
        <button onClick={() => setShowCreate(true)}
          style={{ background: 'var(--vf-accent)', border: 'none', color: '#fff', padding: '9px 20px', borderRadius: 6, cursor: 'pointer', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
          + New Dashboard
        </button>
      </div>

      {/* Dashboard cards grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 14, marginBottom: 28 }}>
        {dashboards.map((d) => {
          const sc = SCOPE_COLOR[d.scope];
          return (
            <div key={d.id}
              style={{ background: 'var(--vf-surface)', border: `1px solid ${d.isDefault ? 'var(--vf-accent)' : 'var(--vf-border-subtle)'}`, borderRadius: 10, padding: 18, display: 'flex', flexDirection: 'column', gap: 10, position: 'relative' as const }}>

              {/* Default badge */}
              {d.isDefault && (
                <div style={{ position: 'absolute', top: 12, right: 12, background: 'var(--vf-success-bg)', border: '1px solid var(--vf-success)', color: 'var(--vf-success)', padding: '2px 7px', borderRadius: 3, fontSize: 9, fontWeight: 700 }}>DEFAULT</div>
              )}

              {/* Title row */}
              <div style={{ paddingRight: d.isDefault ? 60 : 0 }}>
                <div style={{ color: 'var(--vf-text-primary)', fontWeight: 700, fontSize: 15 }}>{d.name}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 5 }}>
                  <span style={{ background: `${sc}22`, border: `1px solid ${sc}`, color: sc, padding: '1px 8px', borderRadius: 10, fontSize: 10, fontWeight: 700 }}>{d.scope}</span>
                  <span style={{ background: 'var(--vf-elevated)', border: '1px solid var(--vf-border-subtle)', color: 'var(--vf-text-muted)', padding: '1px 8px', borderRadius: 10, fontSize: 10 }}>
                    {d.widgets.length} widget{d.widgets.length !== 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              {/* Description */}
              <div style={{ color: 'var(--vf-text-muted)', fontSize: 12, lineHeight: 1.5, flex: 1 }}>{d.description || <span style={{ opacity: 0.4, fontStyle: 'italic' }}>No description</span>}</div>

              {/* Last updated */}
              <div style={{ color: 'var(--vf-text-dim)', fontSize: 11 }}>
                Updated: {new Date(d.updatedAt).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' as const }}>
                <button onClick={() => setActiveDashId(d.id)}
                  style={{ background: 'var(--vf-accent)', border: 'none', color: '#fff', padding: '6px 14px', borderRadius: 4, cursor: 'pointer', fontSize: 12, fontWeight: 600, flex: 1 }}>
                  Open
                </button>
                <button onClick={() => setEditDash(d)}
                  style={{ background: 'none', border: '1px solid var(--vf-border-subtle)', color: 'var(--vf-text-secondary)', padding: '6px 12px', borderRadius: 4, cursor: 'pointer', fontSize: 12 }}>
                  Edit
                </button>
                {!d.isDefault && (
                  <button onClick={() => handleSetDefault(d.id)}
                    style={{ background: 'none', border: '1px solid var(--vf-success)', color: 'var(--vf-success)', padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontSize: 12 }}>
                    ★ Default
                  </button>
                )}
                <button onClick={() => setConfirmDelete(d.id)}
                  style={{ background: 'none', border: '1px solid var(--vf-danger)', color: 'var(--vf-danger)', padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontSize: 12 }}>
                  Delete
                </button>
              </div>
            </div>
          );
        })}

        {/* Empty state / add card */}
        <div onClick={() => setShowCreate(true)}
          style={{ background: 'none', border: '2px dashed var(--vf-border-subtle)', borderRadius: 10, padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, cursor: 'pointer', minHeight: 180 }}>
          <div style={{ fontSize: 32, opacity: 0.5 }}>+</div>
          <div style={{ color: 'var(--vf-text-muted)', fontSize: 13 }}>Create new dashboard</div>
        </div>
      </div>

      {/* ── Dialogs ── */}
      {showCreateDialog && <DashboardDialog existingNames={dashboards.map((d) => d.name)} onSave={handleCreate} onClose={() => setShowCreate(false)} />}
      {editDash         && <DashboardDialog initial={editDash} existingNames={dashboards.map((d) => d.name)} onSave={handleEdit} onClose={() => setEditDash(null)} />}

      {/* Delete confirmation */}
      {confirmDelete && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 10, padding: 24, width: 360, boxShadow: '0 16px 48px rgba(0,0,0,0.5)' }}>
            <div style={{ color: 'var(--vf-text-primary)', fontWeight: 700, fontSize: 16, marginBottom: 8 }}>Delete Dashboard?</div>
            <div style={{ color: 'var(--vf-text-muted)', fontSize: 13, marginBottom: 20 }}>
              "{dashboards.find((d) => d.id === confirmDelete)?.name}" and all its widgets will be permanently removed.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setConfirmDelete(null)}
                style={{ background: 'none', border: '1px solid var(--vf-border-strong)', color: 'var(--vf-text-secondary)', padding: '8px 16px', borderRadius: 4, cursor: 'pointer', fontSize: 13 }}>
                Cancel
              </button>
              <button onClick={() => handleDelete(confirmDelete)}
                style={{ background: 'var(--vf-danger)', border: 'none', color: '#fff', padding: '8px 16px', borderRadius: 4, cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Shared tab bar (mirrors the main dashboard tabs) ──────────────────────────
function TabBar({ activeSlot, navigate, onBack, dashName }: {
  activeSlot: number | null;
  navigate: (path: string) => void;
  onBack: (() => void) | null;
  dashName: string | null;
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center',
      background: 'var(--vf-surface)',
      borderBottom: '1px solid var(--vf-border-subtle)',
      padding: '0 24px',
      boxShadow: 'var(--vf-shadow-low)',
      marginBottom: 20,
    }}>
      {/* Custom / active dashboard tab */}
      <button onClick={() => { if (onBack) onBack(); }}
        style={{
          padding: '14px 20px', border: 'none', background: 'none', cursor: 'pointer',
          fontSize: 13, fontWeight: 700,
          color: 'var(--vf-accent)',
          borderBottom: '2px solid var(--vf-accent)',
          transition: 'color 0.15s',
        }}>
        {dashName ?? 'Custom'}
      </button>

      {/* Dashboard 1 → back to main dashboard */}
      <button onClick={() => navigate('/v2/dashboard')}
        style={{
          padding: '14px 20px', border: 'none', background: 'none', cursor: 'pointer',
          fontSize: 13, fontWeight: 500, color: 'var(--vf-text-secondary)',
          borderBottom: '2px solid transparent', transition: 'color 0.15s',
        }}>
        Dashboard 1
      </button>

      {/* Dashboard 2 and 3 */}
      {([2, 3] as const).map((id) => (
        <button key={id} onClick={() => navigate(`/v2/dashboards?d=${id}`)}
          style={{
            padding: '14px 20px', border: 'none', background: 'none', cursor: 'pointer',
            fontSize: 13, fontWeight: activeSlot === id ? 700 : 500,
            color: activeSlot === id ? 'var(--vf-accent)' : 'var(--vf-text-secondary)',
            borderBottom: activeSlot === id ? '2px solid var(--vf-accent)' : '2px solid transparent',
            transition: 'color 0.15s',
          }}>
          Dashboard {id}
        </button>
      ))}
    </div>
  );
}
