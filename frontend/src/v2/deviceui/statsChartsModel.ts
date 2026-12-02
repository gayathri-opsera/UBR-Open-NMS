/**
 * Data shaping for the Monitor > Graphs charts (pure, tested): the range choices, the lines of a chart from the history answer,
 * and the table recharts draws.
 */
import type { UiChartAxis, UiChartDef, UiChartSeries } from '../../api/uiBuilder.api';
import type { HistoryData } from '../../api/nodeView.api';

/** SkyPoint's ranges (1 Hour … 1 Month, Custom) plus the 3 and 6 months this NMS keeps. */
export const RANGE_OPTIONS: { id: string; label: string; ms: number }[] = [
  { id: '1h', label: '1 Hour', ms: 3600_000 },
  { id: '1d', label: '1 Day', ms: 86400_000 },
  { id: '1w', label: '1 Week', ms: 7 * 86400_000 },
  { id: '1m', label: '1 Month', ms: 30 * 86400_000 },
  { id: '3m', label: '3 Months', ms: 90 * 86400_000 },
  { id: '6m', label: '6 Months', ms: 183 * 86400_000 },
];

export interface ChartLine { key: string; label: string }

/** Table row `instance` belongs to the radio `row`: '2' matches '2' and the link rows '2.1', '2.2'. An empty row matches all. */
export const instanceInRow = (instance: string, row: string): boolean => !row || instance === row || instance.startsWith(`${row}.`);

/** The lines of one chart: a series per configured field; a per-link series becomes one line per link the history holds. */
export function chartLines(chart: UiChartDef, data: HistoryData | null, row = ''): ChartLine[] {
  const out: ChartLine[] = [];
  for (const s of chart.series) {
    // the history holds every statistics row (1 = 2.4 GHz, 2 = Radio 1, 3 = Radio 2): draw only the radio this section is about
    const found = (data?.series ?? []).filter((x) => x.param === s.param && instanceInRow(x.instance, row));
    if (s.perLink) {
      for (const x of found) out.push({ key: `${s.param}~${x.instance}`, label: `${s.label} · link ${x.instance.split('.')[1] ?? x.instance}` });
    } else if (found.length) {
      out.push({ key: `${s.param}~${found[0].instance}`, label: s.label });
    } else {
      out.push({ key: `${s.param}~`, label: s.label });   // no data yet: the legend still names the series
    }
  }
  return out;
}

/** One row per timestamp with a column per line — what a line chart draws. */
export function chartRows(lines: ChartLine[], data: HistoryData | null): Record<string, number>[] {
  const rows = new Map<number, Record<string, number>>();
  for (const x of data?.series ?? []) {
    const key = `${x.param}~${x.instance}`;
    if (!lines.some((l) => l.key === key)) continue;
    for (const [t, v] of x.points) {
      const row = rows.get(t) ?? { t };
      row[key] = v;
      rows.set(t, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.t - b.t);
}

/** "5 min", "2 h", "1 day" — the width of one point. */
export function bucketLabel(seconds: number): string {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} day`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 60)} min`;
}

/** Axis tick text: clock time inside a day, date beyond. */
export function tickLabel(ms: number, spanMs: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  if (spanMs <= 30 * 60_000) return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;   // live window: seconds matter
  if (spanMs <= 2 * 86400_000) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${d.toLocaleString('en-GB', { month: 'short' })} ${d.getDate()}`;
}

export const formatValue = (v: number, decimals = 2): string => (Number.isInteger(v) && decimals === 0 ? String(v) : v.toFixed(decimals));

/** Live graphs: "5:49:13 am" like SkyPoint's live axis (seconds scale). */
export function liveTickLabel(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getHours() % 12 || 12}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}
/** Tick positions of a live axis: one every `stepMs` (default 15 s) inside [from, to]. */
export function liveTicks(from: number, to: number, stepMs = 15_000): number[] {
  const out: number[] = [];
  for (let t = Math.ceil(from / stepMs) * stepMs; t <= to; t += stepMs) out.push(t);
  return out;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "2026-12-03 14:05:00" (local time) */
export const exportTime = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

/** Every charted parameter of every chart as a table: Timestamp + one column per chart / parameter (/ link); one row per stored sample time. */
export function exportTable(charts: UiChartDef[], data: HistoryData | null, row = ''): { header: string[]; rows: (string | number)[][] } {
  const cols: { key: string; head: string }[] = [];
  for (const c of charts) {
    for (const l of chartLines(c, data, row)) {
      if (l.key.slice(-1) === '~') continue;
      const u = c.multiAxis ? getEffectiveUnit(seriesOfKey(c, l.key) ?? { param: '', label: '' }, c) : (c.unit ?? '');
      cols.push({ key: l.key, head: c.multiAxis ? `${c.title} - ${l.label}${u ? ` (${u})` : ''}` : `${c.title}${u ? ` (${u})` : ''} - ${l.label}` });
    }
  }
  const byTime = new Map<number, Record<string, number>>();
  for (const x of data?.series ?? []) {
    const key = `${x.param}~${x.instance}`;
    if (!cols.some((c) => c.key === key)) continue;
    for (const [t, v] of x.points) { const r = byTime.get(t) ?? {}; r[key] = v; byTime.set(t, r); }
  }
  const times = [...byTime.keys()].sort((a, b) => a - b);
  return { header: ['Timestamp', ...cols.map((c) => c.head)], rows: times.map((t) => [exportTime(t), ...cols.map((c) => { const v = byTime.get(t)![c.key]; return v === undefined ? '' : Math.round(v * 1e6) / 1e6; })]) };
}

/** RFC 4180 CSV (quotes cells with comma, quote or line break). */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number) => { const t = String(v); return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ── multi Y-axis charts ───────────────────────────────────────────────────────

export const AXIS_ORDER: UiChartAxis[] = ['left', 'left2', 'right', 'right2'];
/** The series of a chart grouped by Y axis (a series without `axis` is on the left); groups come in the order left, left2, right, right2. */
export function groupSeriesByAxis(chart: UiChartDef): Map<UiChartAxis, UiChartSeries[]> {
  const out = new Map<UiChartAxis, UiChartSeries[]>();
  for (const a of AXIS_ORDER) {
    const list = chart.series.filter((s) => (s.axis ?? 'left') === a);
    if (list.length) out.set(a, list);
  }
  return out;
}
/** Side of the chart an axis sits on: two left axes stack on the left, two right axes on the right. */
export const axisPosition = (axis: UiChartAxis | string): 'left' | 'right' => (axis === 'right' || axis === 'right2' ? 'right' : 'left');
/** Unit of a series: its own, else the chart's ('' when neither has one). */
export const getEffectiveUnit = (series: UiChartSeries, chart: UiChartDef): string => series.unit || chart.unit || '';
/** The series a line (`param~instance`) belongs to. */
export const seriesOfKey = (chart: UiChartDef, key: string): UiChartSeries | undefined => chart.series.find((s) => s.param === key.slice(0, key.lastIndexOf('~')));
