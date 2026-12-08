/**
 * Monitor > Graphs — the history charts of a radio, drawn like the SkyPoint node view: one card per chart, each with its own range
 * (1 Hour, 1 Day, 1 Week, 1 Month, 3 / 6 Months, Custom). The data is what the NMS collected (1-minute samples, hourly averages
 * for older ranges); a chart with no samples yet says so instead of drawing an empty frame.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { UiChartDef, UiChartsConfig } from '../../api/uiBuilder.api';
import type { HistoryData, LiveStatsSample } from '../../api/nodeView.api';
import { Ed } from './InlineEdit';
import { RANGE_OPTIONS, axisPosition, bucketLabel, chartLines, chartRows, exportTable, formatValue, getEffectiveUnit, groupSeriesByAxis, liveTickLabel, liveTicks, seriesOfKey, tickLabel, toCsv } from './statsChartsModel';

export type LiveFetcher = (row: string) => Promise<LiveStatsSample | null>;
export type HistoryFetcher = (q: { group: string; range?: string; from?: string; to?: string; params?: string[]; full?: boolean }) => Promise<HistoryData | null>;

/** Live stream: frequencies on offer (seconds), the one every chart starts with, and how many points a chart keeps (a rolling window). */
export const LIVE_FREQUENCIES = [3, 5, 10];
export const DEFAULT_LIVE_FREQ = 5;
export const LIVE_WINDOW_MS = 5 * 60_000;   // a live graph shows at most the last 5 minutes, whatever the frequency
/** Readings newer than the window ending at `now` (older ones leave on the left). */
export const trimLive = (points: [number, number][], now: number): [number, number][] => points.filter(([t]) => t >= now - LIVE_WINDOW_MS);
/** x domain of a live graph: starts at its first reading (left edge) and fills to the right until it spans 5 minutes, then slides left with the newest reading. */
export function liveDomain(first: number, latest: number): [number, number] {
  const from = latest - first < LIVE_WINDOW_MS ? first : latest - LIVE_WINDOW_MS;
  return [from, from + LIVE_WINDOW_MS];
}
export const SMOOTH_POINTS = 3;      // live values are plotted as a moving average of the last 3 readings
const freqLabel = (s: number) => (s >= 60 ? `${s / 60} min` : `${s} s`);
/** moving average of each point with the (up to) n-1 readings before it */
export function smooth(points: [number, number][], n = SMOOTH_POINTS): [number, number][] {
  return points.map(([t], i) => { const w = points.slice(Math.max(0, i - n + 1), i + 1); return [t, w.reduce((a, [, v]) => a + v, 0) / w.length] as [number, number]; });
}
type LiveBuffer = Record<string, [number, number][]>;   // `param~instance` → points

const COLORS = ['#1b6ec2', '#e07b00', '#2e9d57', '#c0392b', '#7d4cc7', '#00897b', '#8d6e63', '#546e7a'];
const toLocalInput = (ms: number) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };

interface LiveProps {
  buffer: LiveBuffer | undefined;
  freq: number;            // the universal frequency
  error: boolean;
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ExportFormat = 'csv' | 'xlsx';
/** Fetch the stored samples of `charts` (every sample, never live) and download them as one CSV / Excel file; false when the period holds none. */
async function exportCharts(o: { charts: UiChartDef[]; group: string; row: string; fetcher: HistoryFetcher; range: string; custom: { from: string; to: string }; format: ExportFormat; label: string }): Promise<boolean> {
  const { charts, group, row, fetcher, range, custom, format, label } = o;
  const params = [...new Set(charts.flatMap((c) => c.series.map((x) => x.param)))];
  const q = range === 'custom' ? { group, from: new Date(custom.from).toISOString(), to: new Date(custom.to).toISOString(), params, full: true } : { group, range, params, full: true };
  const data = await fetcher(q);
  const { header, rows } = exportTable(charts, data, row);
  if (!rows.length) return false;
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  const name = `${label}_radio-row-${row || 'all'}_${range}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  if (format === 'csv') download(`${name}.csv`, new Blob(['\ufeff', toCsv(header, rows)], { type: 'text/csv;charset=utf-8' }));
  else {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, label.slice(0, 31));
    download(`${name}.xlsx`, new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }
  return true;
}

/** Average (and peak) of each drawn line over what the graph shows. */
function AverageBar({ lines, rows, unit, unitOf, decimals }: { lines: { key: string; label: string }[]; rows: Record<string, number>[]; unit?: string; unitOf?: (key: string) => string; decimals: number }) {
  const stats = lines.map((l) => {
    const v = rows.map((r) => r[l.key]).filter((x): x is number => typeof x === 'number');
    return v.length ? { label: l.label, unit: unitOf ? unitOf(l.key) : (unit ?? ''), avg: v.reduce((a, b) => a + b, 0) / v.length, max: Math.max(...v) } : null;
  }).filter((x): x is { label: string; unit: string; avg: number; max: number } => !!x);
  if (!stats.length) return null;
  return (
    <div className="dv-chart-avg" aria-label="Averages">
      {stats.map((x) => <span key={x.label}><b>{x.label}</b> avg {formatValue(x.avg, decimals)}{x.unit ? ` ${x.unit}` : ''} · peak {formatValue(x.max, decimals)}</span>)}
    </div>
  );
}

function ChartCard({ chart, group, row, fetcher, range, setRange, live, onEdit }: { chart: UiChartDef; onEdit?: (patch: Partial<UiChartDef>) => void; group: string; row: string; fetcher?: HistoryFetcher; range: string; setRange: (r: string) => void; live?: LiveProps }) {
  const [custom, setCustom] = useState({ from: toLocalInput(Date.now() - 86400_000), to: toLocalInput(Date.now()) });
  const [data, setData] = useState<HistoryData | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [exp, setExp] = useState<'idle' | 'busy' | 'empty' | 'error'>('idle');
  // full screen: the same card (so range, selection and live data stay) fills the window; Esc or the button closes it
  const [full, setFull] = useState(false);
  const [vh, setVh] = useState(() => (typeof window === 'undefined' ? 800 : window.innerHeight));
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    const onSize = () => setVh(window.innerHeight);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey); window.addEventListener('resize', onSize); onSize();
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onSize); };
  }, [full]);
  const seq = useRef(0);
  const params = useMemo(() => [...new Set(chart.series.map((s) => s.param))], [chart]);

  const isLive = range === 'live' && !!live;
  const load = (r: string, c = custom) => {
    if (!fetcher || r === 'live') return;
    const my = ++seq.current;
    setState('loading');
    const q = r === 'custom' ? { group, from: new Date(c.from).toISOString(), to: new Date(c.to).toISOString(), params } : { group, range: r, params };
    fetcher(q).then((d) => { if (my === seq.current) { setData(d); setState('idle'); } }).catch(() => { if (my === seq.current) setState('error'); });
  };
  useEffect(() => {
    if (range === 'custom' || range === 'live') return;
    load(range);
    // a chart that ends "now" keeps up with the collector (a sample every minute)
    const t = range === '1h' || range === '1d' ? setInterval(() => load(range), 60_000) : null;
    return () => { if (t) clearInterval(t); seq.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, group, fetcher]);

  // live: the rolling buffer is shaped like a history answer so the same lines / rows / axes are used
  const liveData = useMemo<HistoryData | null>(() => {
    if (!isLive) return null;
    const series = Object.entries(live!.buffer ?? {}).filter(([k]) => chart.series.some((s) => s.param === k.slice(0, k.lastIndexOf('~'))))
      .map(([k, points]) => { const i = k.lastIndexOf('~'); return { param: k.slice(0, i), instance: k.slice(i + 1).replace(/-/g, '.'), points: smooth(points) }; });
    const latest = series.reduce((m, x) => Math.max(m, x.points[x.points.length - 1]?.[0] ?? 0), 0) || Date.now();
    const first = series.reduce((m, x) => Math.min(m, x.points[0]?.[0] ?? latest), latest);
    const [from, to] = liveDomain(first, latest);
    return { from, to, bucketSeconds: live!.freq, source: 'live', samples: series.length, series };
  }, [isLive, live, chart]);
  const shown = isLive ? liveData : data;
  // the parameters drawn: every one by default; the buttons next to the title switch each on or off (one or several)
  const [off, setOff] = useState<string[]>([]);
  const toggle = (param: string) => setOff((cur) => (cur.includes(param) ? cur.filter((p) => p !== param) : [...cur, param]));
  const allLines = useMemo(() => chartLines(chart, shown, row), [chart, shown, row]);
  const lines = useMemo(() => allLines.filter((l) => !off.includes(l.key.slice(0, l.key.lastIndexOf('~')))), [allLines, off]);
  const rows = useMemo(() => chartRows(lines, shown), [lines, shown]);
  const noneSelected = chart.series.length > 1 && chart.series.every((sr) => off.includes(sr.param));
  const decimals = chart.decimals ?? 2;
  const span = shown ? shown.to - shown.from : 86400_000;
  const empty = rows.length === 0;

  const paramToggle = (sr: UiChartDef['series'][number], i: number) => onEdit
    // designer: the legend text of each line is edited in place (double-click), like every other label of the screen
    ? <span key={sr.param + i}><input type="checkbox" checked readOnly disabled />
        <Ed value={sr.label} onCommit={(v) => onEdit({ series: chart.series.map((x, k) => (k === i ? { ...x, label: v.trim() || x.label } : x)) })} /></span>
    : <label key={sr.param + i}><input type="checkbox" checked={!off.includes(sr.param)} onChange={() => toggle(sr.param)} />{sr.label}</label>;
  const axes = chart.multiAxis ? [...groupSeriesByAxis(chart).entries()] : [];   // [axis, series[]] — an axis stays drawn even when all its series are switched off
  const yFmt = (v: number) => formatValue(v, decimals > 1 ? 1 : decimals);
  const unitOfKey = (k: string) => { const sr = seriesOfKey(chart, k); return sr ? getEffectiveUnit(sr, chart) : (chart.unit ?? ''); };
  const colorOf = (key: string, i: number) => seriesOfKey(chart, key)?.color || COLORS[i % COLORS.length];

  // the page wrapper is transformed (page animation), which would pin a fixed child inside it: the expanded card goes to <body>
  const frame = (card: ReactElement) => (full && typeof document !== 'undefined' ? createPortal(<div className="dv-root dv-fs-layer">{card}</div>, document.body) : card);
  return frame(
    <section className={`dv-chart${full ? ' dv-chart-full' : ''}`} data-chart={chart.id} data-multi={chart.multiAxis ? 'true' : undefined}
      {...(full ? { role: 'dialog', 'aria-modal': true, 'aria-label': `${chart.title} — full screen` } : {})}>
      <header className="dv-chart-head">
        <h4>{onEdit ? <Ed value={chart.title} onCommit={(v) => onEdit({ title: v.trim() || chart.title })} /> : chart.title}{onEdit ? <small> (<Ed value={chart.unit ?? ''} placeholder="unit" onCommit={(v) => onEdit({ unit: v.trim() || undefined })} />)</small> : chart.unit ? <small> ({chart.unit})</small> : null}</h4>
        <button type="button" className="dv-chart-expand" aria-expanded={full} aria-label={full ? `Close full screen of ${chart.title}` : `Expand ${chart.title} to full screen`}
          title={full ? 'Close full screen (Esc)' : 'Expand to full screen'} onClick={() => setFull((v) => !v)}>{full ? '✕ Close' : '⛶ Expand'}</button>
        <div className="dv-chart-ranges" role="group" aria-label={`${chart.title} range`}>
          {live && <button type="button" className={range === 'live' ? 'on' : ''} aria-pressed={range === 'live'} onClick={() => setRange('live')}>Live</button>}
          {RANGE_OPTIONS.map((o) => (
            <button key={o.id} type="button" className={range === o.id ? 'on' : ''} aria-pressed={range === o.id} onClick={() => setRange(o.id)}>{o.label}</button>
          ))}
          <button type="button" className={range === 'custom' ? 'on' : ''} aria-pressed={range === 'custom'} onClick={() => { setRange('custom'); load('custom'); }}>Custom</button>
        </div>
      </header>
      {range === 'custom' && (
        <div className="dv-chart-custom">
          <label>From <input type="datetime-local" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /></label>
          <label>To <input type="datetime-local" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></label>
          <button type="button" onClick={() => load('custom', custom)} disabled={!custom.from || !custom.to || custom.from >= custom.to}>Apply</button>
        </div>
      )}
      {fetcher && chart.export?.formats?.length ? (
        <div className="dv-chart-export" role="group" aria-label={`${chart.title} export`}>
          <span>Export this graph:</span>
          {chart.export!.formats.map((f) => (
            <button key={f} type="button" disabled={isLive || exp === 'busy'} title={isLive ? 'Live readings are not exported — pick a stored range (1 Hour … 6 Months)' : `Download ${chart.title} (${range === 'custom' ? 'custom range' : range}) as ${f === 'csv' ? 'CSV' : 'Excel'}`}
              onClick={() => { setExp('busy'); exportCharts({ charts: [chart], group, row, fetcher, range, custom, format: f, label: chart.id }).then((ok) => setExp(ok ? 'idle' : 'empty')).catch(() => setExp('error')); }}>{f === 'csv' ? 'CSV' : 'Excel'}</button>
          ))}
          {exp === 'empty' && <small role="status">No stored data in this period.</small>}
          {exp === 'error' && <small role="alert">The export failed.</small>}
        </div>
      ) : null}
      {(chart.series.length > 1 || onEdit) && (
        <div className="dv-chart-params" role="group" aria-label={`${chart.title} parameters`}>
          {chart.multiAxis
            ? (['left', 'right'] as const).map((side) => {
              const items = chart.series.map((sr, i) => ({ sr, i })).filter(({ sr }) => axisPosition(sr.axis ?? 'left') === side);
              if (!items.length) return null;
              return (
                <div key={side} className="dv-chart-params-group" role="group" aria-label={`${side === 'left' ? 'Left' : 'Right'} axis`}>
                  <b>{side === 'left' ? 'Left axis' : 'Right axis'}</b>
                  {items.map(({ sr, i }) => paramToggle(sr, i))}
                </div>
              );
            })
            : chart.series.map((sr, i) => paramToggle(sr, i))}
        </div>
      )}
      <div className="dv-chart-body">
        {noneSelected ? <div className="dv-chart-empty">Select at least one parameter to draw the graph.</div>
          : !fetcher && !live ? <div className="dv-chart-empty">Chart preview — history is drawn on a device’s Node View.</div>
          : isLive && live!.error && empty ? <div className="dv-chart-empty">The live reading failed — retrying every {freqLabel(live!.freq)}.</div>
          : isLive && empty ? <div className="dv-chart-empty">Waiting for the first readings — a counter needs two readings to give a rate.</div>
          : state === 'error' ? <div className="dv-chart-empty">The history could not be loaded.</div>
          : empty ? <div className="dv-chart-empty">{state === 'loading' ? 'Loading…' : 'No history for this period yet — a sample is stored every minute.'}</div>
          : (
            <ResponsiveContainer width="100%" height={full ? Math.max(320, vh - 330) : chart.multiAxis ? 320 : 220}>
              <AreaChart data={rows} margin={{ top: 6, right: 14, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e3e6ea" />
                {isLive && shown
                  ? <XAxis dataKey="t" type="number" scale="time" domain={[shown.from, shown.to]} ticks={liveTicks(shown.from, shown.to)} interval={0} tickFormatter={liveTickLabel} tick={{ fontSize: 10 }} angle={-35} textAnchor="end" height={52} />
                  : <XAxis dataKey="t" type="number" scale="time" domain={[shown?.from ?? 'dataMin', shown?.to ?? 'dataMax']} tickFormatter={(v: number) => tickLabel(v, span)} tick={{ fontSize: 11 }} />}
                {chart.multiAxis
                  ? axes.map(([axis, list]) => {
                    const side = axisPosition(axis);
                    const u = getEffectiveUnit(list[0], chart);
                    return <YAxis key={axis} yAxisId={axis} orientation={side} domain={[0, 'auto']} tick={{ fontSize: 11 }} width={axis.endsWith('2') ? 60 : 52} tickFormatter={yFmt}
                      label={u ? { value: u, angle: -90, position: side === 'left' ? 'insideLeft' : 'insideRight', style: { fontSize: 11, textAnchor: 'middle' } } : undefined} />;
                  })
                  : <YAxis domain={[0, 'auto']} tick={{ fontSize: 11 }} width={52} tickFormatter={yFmt} />}
                <Tooltip labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                  formatter={(v, _n, item) => { const u = chart.multiAxis ? unitOfKey(String((item as { dataKey?: unknown } | undefined)?.dataKey ?? '')) : (chart.unit ?? ''); return typeof v === 'number' ? `${formatValue(v, decimals)}${u ? ` ${u}` : ''}` : String(v); }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {lines.map((l, i) => <Area key={l.key} type="linear" dataKey={l.key} name={l.label} {...(chart.multiAxis ? { yAxisId: seriesOfKey(chart, l.key)?.axis ?? 'left' } : {})} stroke={colorOf(l.key, i)} fill={colorOf(l.key, i)} fillOpacity={0.25} dot={false} strokeWidth={1.6} connectNulls isAnimationActive={false} />)}
              </AreaChart>
            </ResponsiveContainer>
          )}
      </div>
      {shown && !empty && <AverageBar lines={lines} rows={rows} unit={chart.unit} decimals={decimals} unitOf={chart.multiAxis ? (k) => { const sr = seriesOfKey(chart, k); return sr ? getEffectiveUnit(sr, chart) : ''; } : undefined} />}
      {shown && !empty && <footer className="dv-chart-foot">{shown.source === 'live'
        ? `Live · a reading every ${freqLabel(shown.bucketSeconds)} · each point is the average of the last ${SMOOTH_POINTS} readings`
        : `Collected every minute · each point is the average of the ${shown.source === 'raw' ? '1-minute samples' : 'hourly averages'} in ${bucketLabel(shown.bucketSeconds)}`}</footer>}
    </section>,
  );
}

export default function StatsCharts({ config, group, fetcher, liveFetcher, onEditChart }: { config?: UiChartsConfig; group: string; fetcher?: HistoryFetcher; liveFetcher?: LiveFetcher; onEditChart?: (chartId: string, patch: Partial<UiChartDef>) => void }) {
  const charts = config?.charts ?? [];
  const row = config?.row ?? '';
  const [ranges, setRanges] = useState<Record<string, string>>({});
  // the universal choice: 'live-5' / 'live-10' (live stream at that frequency) or a history range ('1h' … '6m'); a chart's own buttons override it
  const [universal, setUniversal] = useState('');   // off by default: no live stream until a view is chosen; each graph shows its own 1 Day history
  // the last live frequency chosen: a graph switched to Live while the universal choice is a history range still uses it
  const [liveFreq, setLiveFreq] = useState(DEFAULT_LIVE_FREQ);
  const globalFreq = liveFreq;
  const universalRange = universal === '' ? '1d' : universal.startsWith('live-') ? 'live' : universal;
  const [buffers, setBuffers] = useState<Record<string, LiveBuffer>>({});
  const [liveError, setLiveError] = useState(false);
  const rangeOf = (id: string) => ranges[id] ?? (liveFetcher ? universalRange : '1d');
  const freqOf = (_id: string) => globalFreq;
  const lastAt = useRef<Record<string, number>>({});

  // a graph that is not live (or whose frequency changed) forgets what it pulled: coming back to Live starts from an empty graph again
  const liveKey = charts.filter((c) => rangeOf(c.id) === 'live').map((c) => c.id).join(',');
  useEffect(() => {
    setBuffers((prev) => {
      const keep = liveKey ? liveKey.split(',') : [];
      const gone = Object.keys(prev).filter((id) => !keep.includes(id));
      if (!gone.length) return prev;
      const next = { ...prev };
      for (const id of gone) { delete next[id]; delete lastAt.current[id]; }
      return next;
    });
  }, [liveKey]);
  useEffect(() => { setBuffers({}); lastAt.current = {}; }, [liveFreq]);

  // one poller for the whole tab at the fastest frequency a live chart asks for; each chart keeps a reading only when its own frequency has passed
  const liveIds = charts.filter((c) => rangeOf(c.id) === 'live').map((c) => c.id);
  const minFreq = liveFetcher && liveIds.length ? Math.min(...liveIds.map(freqOf)) : 0;
  const latest = useRef({ charts, liveIds, freqOf });
  latest.current = { charts, liveIds, freqOf };
  useEffect(() => {
    if (!liveFetcher || !minFreq) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const s = await liveFetcher(row);
          if (stop) return;
          setLiveError(false);
          if (s) {
            const { charts: cs, liveIds: ids, freqOf: f } = latest.current;
            setBuffers((prev) => {
              const next = { ...prev };
              for (const c of cs) {
                if (!ids.includes(c.id)) continue;
                const last = lastAt.current[c.id] ?? 0;
                if (s.ts - last < f(c.id) * 1000 - 500) continue;
                const params = new Set(c.series.map((x) => x.param));
                const buf: LiveBuffer = { ...(next[c.id] ?? {}) };
                let any = false;
                for (const [k, v] of Object.entries(s.values)) {
                  if (!params.has(k.slice(0, k.lastIndexOf('~')))) continue;
                  buf[k] = trimLive([...(buf[k] ?? []), [s.ts, v] as [number, number]], s.ts);
                  any = true;
                }
                if (any) { next[c.id] = buf; lastAt.current[c.id] = s.ts; }
              }
              return next;
            });
          }
        } catch { if (!stop) setLiveError(true); }
      }
      if (!stop) timer = setTimeout(tick, minFreq * 1000);
    };
    void tick();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [liveFetcher, row, minFreq]);

  if (!config || !charts.length) return <div className="dv-note" style={{ opacity: .6 }}>No charts are defined for this section.</div>;
  return (
    <div>
      {liveFetcher && (
        <div className="dv-charts-bar">
          <label>View (all graphs){' '}
            <select aria-label="Universal live frequency" value={universal} onChange={(e) => { setUniversal(e.target.value); if (e.target.value.startsWith('live-')) setLiveFreq(Number(e.target.value.slice(5))); setRanges({}); }}>
              <option value="">Not selected</option>
              {LIVE_FREQUENCIES.map((f) => <option key={f} value={`live-${f}`}>Live · {freqLabel(f)}</option>)}
              {RANGE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <small>Applies to every graph on this tab; a graph's own buttons override it.</small>
        </div>
      )}
      <div className="dv-charts">
        {charts.map((c) => (
          <ChartCard key={c.id} chart={c} group={group} row={row} fetcher={fetcher} onEdit={onEditChart ? (p) => onEditChart(c.id, p) : undefined}
            range={rangeOf(c.id)} setRange={(r) => setRanges((p) => ({ ...p, [c.id]: r }))}
            live={liveFetcher ? { buffer: buffers[c.id], freq: globalFreq, error: liveError } : undefined} />
        ))}
      </div>
    </div>
  );
}
