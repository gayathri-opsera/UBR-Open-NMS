/**
 * Custom UI Builder v2 — editor of a Graphs section (layout "charts", e.g. Monitor > Graphs). Like every other tab, an admin can
 * change what is mapped to which OID (the section's fields = the graph parameters) and decide which graphs exist, what they draw
 * (series: parameter, label, rate / per-link) and whether each graph has export buttons. Everything is stored in the template.
 */
import type { CSSProperties } from 'react';
import type { UiChartAxis, UiChartDef, UiChartsConfig, UiDescriptorField, UiDescriptorSection } from '../../api/uiBuilder.api';

const lbl: CSSProperties = { display: 'block', fontSize: 10, fontWeight: 600, color: 'var(--vf-text-muted)', margin: '8px 0 3px', textTransform: 'uppercase', letterSpacing: 0.3 };
const inp: CSSProperties = { width: '100%', fontSize: 12, padding: '4px 6px', borderRadius: 5, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-elevated)', color: 'var(--vf-text-primary)', boxSizing: 'border-box' };
const btn: CSSProperties = { fontSize: 11, padding: '3px 8px', borderRadius: 6, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-elevated)', color: 'var(--vf-text-primary)', cursor: 'pointer' };
const card: CSSProperties = { border: '1px solid var(--vf-border-subtle)', borderRadius: 6, padding: 8, marginBottom: 8 };
const bad: CSSProperties = { color: 'var(--vf-danger)', fontSize: 10 };

const newId = () => `f_${Math.random().toString(16).slice(2, 10)}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'graph';

export default function GraphsEditor({ section, onPatchSection, onPatchField, onSelectField }: {
  section: UiDescriptorSection;
  onPatchSection: (patch: Partial<UiDescriptorSection>) => void;
  onPatchField: (fieldId: string, patch: Partial<UiDescriptorField>) => void;
  onSelectField: (fieldId: string) => void;
}) {
  const cfg: UiChartsConfig = section.uiCharts ?? { row: '2', charts: [] };
  const fields = [...section.fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).filter((f) => f.elementType === 'table-block' || f.elementType === 'field-label');
  const params = fields.map((f) => f.mibObject).filter((x): x is string => !!x);
  const setCfg = (p: Partial<UiChartsConfig>) => onPatchSection({ uiCharts: { ...cfg, ...p } });
  const setChart = (i: number, p: Partial<UiChartDef>) => setCfg({ charts: cfg.charts.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const setSeries = (i: number, j: number, p: Partial<UiChartDef['series'][number]>) => setChart(i, { series: cfg.charts[i].series.map((s, k) => (k === j ? { ...s, ...p } : s)) });
  const move = (i: number, d: number) => { const a = [...cfg.charts]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setCfg({ charts: a }); };

  /** renaming a parameter keeps the graphs that draw it */
  const renameParam = (f: UiDescriptorField, name: string) => {
    const old = f.mibObject;
    onPatchField(f.fieldId, { mibObject: name });
    if (old && old !== name) setCfg({ charts: cfg.charts.map((c) => ({ ...c, series: c.series.map((s) => (s.param === old ? { ...s, param: name } : s)) })) });
  };
  const addParam = () => {
    const n = section.fields.length;
    const name = `param${n + 1}`;
    onPatchSection({ fields: [...section.fields, { fieldId: newId(), elementType: 'table-block', label: `Parameter ${n + 1}`, labelLevel: 'field', mibObject: name, oid: '', syntax: 'STRING', access: 'read-only', widget: 'Data table', pollInterval: 30, order: n } as UiDescriptorField] });
  };
  const removeParam = (f: UiDescriptorField) => {
    if (cfg.charts.some((c) => c.series.some((s) => s.param === f.mibObject)) && !window.confirm(`“${f.label}” is drawn by a graph. Remove it and its series?`)) return;
    onPatchSection({ fields: section.fields.filter((x) => x.fieldId !== f.fieldId), uiCharts: { ...cfg, charts: cfg.charts.map((c) => ({ ...c, series: c.series.filter((s) => s.param !== f.mibObject) })) } });
  };

  return (
    <div data-testid="graphs-editor">
      <label style={lbl}>Graph parameters — OID mapping</label>
      <div style={{ fontSize: 10, color: 'var(--vf-text-muted)', marginBottom: 4 }}>
        What the graphs read. Use the table row of the radio in “Statistics row” below; per-link parameters (column OIDs of the link table) are read for each link of that radio.
      </div>
      {fields.map((f) => (
        <div key={f.fieldId} style={card}>
          <div style={{ display: 'flex', gap: 4 }}>
            <input style={{ ...inp, flex: 1 }} aria-label={`Label of ${f.mibObject}`} value={f.label} onChange={(e) => onPatchField(f.fieldId, { label: e.target.value })} />
            <button style={btn} title="Open in the field inspector (units, MIB binding…)" onClick={() => onSelectField(f.fieldId)}>Edit</button>
            <button style={btn} title="Remove this parameter" onClick={() => removeParam(f)}>✕</button>
          </div>
          <label style={lbl}>Parameter name (used by the graphs)</label>
          <input style={{ ...inp, fontFamily: 'monospace' }} aria-label={`Parameter name of ${f.label}`} value={f.mibObject ?? ''} onChange={(e) => renameParam(f, e.target.value)} />
          <label style={lbl}>OID (column / object)</label>
          <input style={{ ...inp, fontFamily: 'monospace' }} aria-label={`OID of ${f.label}`} value={f.oid ?? ''} placeholder=".1.3.6.1.4.1.…" onChange={(e) => onPatchField(f.fieldId, { oid: e.target.value })} />
          {!f.oid && <div style={bad}>No OID — a template cannot be published with a bound parameter that has none.</div>}
        </div>
      ))}
      <button style={btn} onClick={addParam}>+ Parameter</button>

      <label style={lbl}>Statistics row (the radio these graphs belong to)</label>
      <input style={inp} aria-label="Statistics row" value={cfg.row} title="Table row index: 2 = Radio 1, 3 = Radio 2, 1 = 2.4 GHz" onChange={(e) => setCfg({ row: e.target.value })} />

      <label style={lbl}>Graphs</label>
      {cfg.charts.map((c, i) => (
        <div key={`${c.id}-${i}`} style={card} data-chart-editor={c.id}>
          <div style={{ display: 'flex', gap: 4 }}>
            <input style={{ ...inp, flex: 1 }} aria-label={`Title of graph ${c.id}`} value={c.title} onChange={(e) => setChart(i, { title: e.target.value })} />
            <button style={btn} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button style={btn} title="Move down" disabled={i === cfg.charts.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button style={btn} title="Remove this graph" onClick={() => { if (window.confirm(`Remove the graph “${c.title}”?`)) setCfg({ charts: cfg.charts.filter((_, k) => k !== i) }); }}>✕</button>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <div style={{ flex: 1 }}><label style={lbl}>Id</label><input style={inp} aria-label={`Id of graph ${c.title}`} value={c.id} onChange={(e) => setChart(i, { id: e.target.value })} /></div>
            <div style={{ width: 70 }}><label style={lbl}>Unit</label><input style={inp} aria-label={`Unit of ${c.title}`} value={c.unit ?? ''} onChange={(e) => setChart(i, { unit: e.target.value || undefined })} /></div>
            <div style={{ width: 54 }}><label style={lbl}>Dec.</label><input style={inp} type="number" min={0} max={6} aria-label={`Decimals of ${c.title}`} value={c.decimals ?? ''} onChange={(e) => setChart(i, { decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(6, parseInt(e.target.value, 10) || 0)) })} /></div>
          </div>
          <label style={lbl}>Data export buttons (stored data)</label>
          <div style={{ display: 'flex', gap: 12, fontSize: 11 }}>
            {(['csv', 'xlsx'] as const).map((f) => (
              <label key={f} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <input type="checkbox" aria-label={`${f === 'csv' ? 'CSV' : 'Excel'} export of ${c.title}`} checked={!!c.export?.formats.includes(f)}
                  onChange={(e) => { const cur = c.export?.formats ?? []; const next = e.target.checked ? [...cur, f] : cur.filter((x) => x !== f); setChart(i, { export: next.length ? { formats: next } : undefined }); }} />
                {f === 'csv' ? 'CSV' : 'Excel'}
              </label>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11, marginTop: 8 }} title="Draw the lines on several Y scales (left, right, left 2, right 2), each with its own unit">
            <input type="checkbox" aria-label={`Multi Y-axis of ${c.title}`} checked={!!c.multiAxis}
              onChange={(e) => setChart(i, { multiAxis: e.target.checked || undefined, ...(e.target.checked ? { series: c.series.map((x) => ({ ...x, axis: x.axis ?? 'left' })) } : {}) })} />
            Multi Y-axis
          </label>
          <label style={lbl}>Series (lines drawn)</label>
          {c.series.map((s, j) => (
            <div key={j} style={{ marginBottom: 6 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <select style={{ ...inp, flex: 1 }} aria-label={`Parameter of series ${s.label} in ${c.title}`} value={s.param} onChange={(e) => setSeries(i, j, { param: e.target.value })}>
                  {!params.includes(s.param) && <option value={s.param}>{s.param} (not mapped)</option>}
                  {params.map((p) => <option key={p} value={p}>{fields.find((f) => f.mibObject === p)?.label ?? p}</option>)}
                </select>
                <input style={{ ...inp, width: 90 }} aria-label={`Legend of series ${s.param} in ${c.title}`} value={s.label} onChange={(e) => setSeries(i, j, { label: e.target.value })} />
                <button style={btn} title="Remove this series" onClick={() => setChart(i, { series: c.series.filter((_, k) => k !== j) })}>✕</button>
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: 10, marginTop: 2 }}>
                <label style={{ display: 'flex', gap: 3, alignItems: 'center' }} title="A counter: drawn as a per-second rate">
                  <input type="checkbox" checked={!!s.rate} onChange={(e) => setSeries(i, j, { rate: e.target.checked || undefined })} />Counter → rate/s</label>
                <label style={{ display: 'flex', gap: 3, alignItems: 'center' }} title="One line per link of the radio (link table column)">
                  <input type="checkbox" checked={!!s.perLink} onChange={(e) => setSeries(i, j, { perLink: e.target.checked || undefined })} />One line per link</label>
              </div>
              {c.multiAxis && (
                <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                  <select style={{ ...inp, width: 86 }} aria-label={`Axis of ${s.label} in ${c.title}`} value={s.axis ?? 'left'} onChange={(e) => setSeries(i, j, { axis: e.target.value as UiChartAxis })}>
                    <option value="left">left</option><option value="right">right</option><option value="left2">left2</option><option value="right2">right2</option>
                  </select>
                  <input style={{ ...inp, width: 70 }} aria-label={`Unit of ${s.label} in ${c.title}`} placeholder="unit" value={s.unit ?? ''} onChange={(e) => setSeries(i, j, { unit: e.target.value || undefined })} />
                  <input style={{ ...inp, width: 90, fontFamily: 'monospace' }} aria-label={`Colour of ${s.label} in ${c.title}`} placeholder="#1b6ec2" value={s.color ?? ''} onChange={(e) => setSeries(i, j, { color: e.target.value || undefined })} />
                </div>
              )}
              {!params.includes(s.param) && <div style={bad}>This series has no parameter in the list above, so it draws nothing.</div>}
            </div>
          ))}
          <button style={btn} disabled={!params.length} onClick={() => setChart(i, { series: [...c.series, { param: params[0], label: fields[0]?.label ?? params[0] }] })}>+ Series</button>
        </div>
      ))}
      <button style={btn} onClick={() => {
        const title = `Graph ${cfg.charts.length + 1}`;
        const used = new Set(cfg.charts.map((c) => c.id));
        let id = slug(title);
        for (let n = 2; used.has(id); n += 1) id = `${slug(title)}-${n}`;
        setCfg({ charts: [...cfg.charts, { id, title, export: { formats: ['csv', 'xlsx'] }, series: params[0] ? [{ param: params[0], label: fields[0]?.label ?? params[0] }] : [] }] });
      }}>+ Graph</button>
    </div>
  );
}
