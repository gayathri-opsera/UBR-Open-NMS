/**
 * WidgetStudioPanel.tsx — WO-053 / WO-054
 *
 * 4-tab widget editor panel for the Custom Dashboard builder.
 *
 * Tabs:
 *  1. Metric     — metricName dropdown, dataset, grain
 *  2. Formula    — formula builder with NMS_MEASURES chips
 *  3. Thresholds — ThresholdBands editor with lowerIsBetter toggle
 *  4. Layout     — weight slider, layoutType select, dateRange
 */
import React, { useState } from 'react';
import { NMS_MEASURES } from '../../../api/dashboard.types';
import type { Widget, ThresholdBands } from '../../../api/dashboard.types';

// ── Types ─────────────────────────────────────────────────────────────────────

/** REQ-06: One column definition in a table-layout widget. */
export interface TableColumn {
  id: string;
  label: string;
  measure?: string;          // NMS measure or formula
  groupLevel: number;        // 0 = data row; 1/2/3 = grouping hierarchy level
}

export interface WidgetStudioPanelProps {
  widget: Partial<Widget>;
  onChange: (patch: Partial<Widget>) => void;
}

type StudioTab = 'metric' | 'formula' | 'thresholds' | 'layout';

// ── Helpers ───────────────────────────────────────────────────────────────────

function isBalancedParens(expr: string): boolean {
  let depth = 0;
  for (const ch of expr) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

function validateFormula(formula: string): string | null {
  if (!formula.trim()) return null; // empty is valid (no formula)
  if (!isBalancedParens(formula)) return 'Unbalanced parentheses.';
  // Check only NMS_MEASURES identifiers are used (allow arithmetic + whitespace + parens + numbers)
  const withoutOps = formula.replace(/[\d\s+\-*/().]/g, '');
  if (withoutOps.length === 0) return null; // pure arithmetic
  // Extract identifiers
  const identifiers = formula.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  const invalid = identifiers.filter((id) => !(NMS_MEASURES as readonly string[]).includes(id));
  if (invalid.length > 0) return `Unknown metric(s): ${invalid.join(', ')}. Use NMS measures only.`;
  return null;
}

// ── Sub-components ────────────────────────────────────────────────────────────

// WO-053: FormulaBuilder
function FormulaBuilder({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const error = validateFormula(value);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const appendMeasure = (measure: string) => {
    const ta = textareaRef.current;
    if (!ta) {
      onChange(value + (value ? ' + ' : '') + measure);
      return;
    }
    const start = ta.selectionStart;
    const end   = ta.selectionEnd;
    const before = value.slice(0, start);
    const after  = value.slice(end);
    const sep = before.length > 0 && !before.endsWith(' ') ? ' ' : '';
    onChange(`${before}${sep}${measure}${after}`);
    // Move cursor after inserted text
    const newPos = start + sep.length + measure.length;
    setTimeout(() => { ta.setSelectionRange(newPos, newPos); ta.focus(); }, 0);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <label style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--vf-text-muted)', display: 'block', marginBottom: 4 }}>
          Formula Expression
        </label>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="e.g. (throughput_ul + throughput_dl) / 2"
          rows={3}
          style={{
            width: '100%', padding: '8px 10px', borderRadius: 6, fontSize: 13,
            border: `1px solid ${error ? 'var(--vf-danger)' : 'var(--vf-border-subtle)'}`,
            background: 'var(--vf-surface)', color: 'var(--vf-text-primary)',
            resize: 'vertical', fontFamily: 'var(--vf-font-mono)',
            boxSizing: 'border-box',
          }}
        />
        {error && <div style={{ fontSize: 11, color: 'var(--vf-danger)', marginTop: 3 }}>{error}</div>}
        {!error && value.trim() && <div style={{ fontSize: 11, color: '#22c55e', marginTop: 3 }}>✓ Formula is valid</div>}
      </div>

      {/* NMS Measure chips */}
      <div>
        <div style={{ fontSize: 11, color: 'var(--vf-text-muted)', marginBottom: 6 }}>Click a chip to insert:</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {NMS_MEASURES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => appendMeasure(m)}
              style={{
                fontSize: 10, padding: '3px 8px', borderRadius: 4, cursor: 'pointer',
                background: 'var(--vf-accent-subtle)', color: 'var(--vf-accent)',
                border: '1px solid rgba(99,102,241,0.3)', fontFamily: 'var(--vf-font-mono)',
                transition: 'background 0.1s',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(99,102,241,0.2)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--vf-accent-subtle)')}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// WO-054: ThresholdBandsEditor
const BAND_COLORS = {
  excellent:        '#22c55e',
  good:             '#f59e0b',
  needsImprovement: '#ef4444',
};

function ThresholdBandsEditor({
  value,
  onChange,
}: {
  value: ThresholdBands | null;
  onChange: (v: ThresholdBands | null) => void;
}) {
  const enabled = value !== null;
  const draft = value ?? {
    excellent:        { min: 0,  max: 50  },
    good:             { min: 50, max: 75  },
    needsImprovement: { min: 75, max: 100 },
    lowerIsBetter: false,
  };

  const toggle = () => onChange(enabled ? null : draft);

  const patchBand = (band: keyof Omit<ThresholdBands, 'lowerIsBetter'>, field: 'min' | 'max', val: number) => {
    if (!enabled) return;
    onChange({ ...draft, [band]: { ...draft[band], [field]: val } });
  };

  const inputStyle: React.CSSProperties = { width: 70, padding: '5px 6px', borderRadius: 5, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-surface)', color: 'var(--vf-text-primary)', fontSize: 12, textAlign: 'right' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
        <input type="checkbox" checked={enabled} onChange={toggle} />
        Enable Threshold Bands
      </label>

      {enabled && (
        <>
          {(['excellent', 'good', 'needsImprovement'] as const).map((band) => (
            <div key={band} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {/* Color swatch */}
              <div style={{ width: 12, height: 12, borderRadius: 3, background: BAND_COLORS[band], flexShrink: 0 }} />
              <span style={{ fontSize: 12, fontWeight: 600, minWidth: 120, color: 'var(--vf-text-primary)', textTransform: 'capitalize' }}>
                {band === 'needsImprovement' ? 'Needs Improvement' : band.charAt(0).toUpperCase() + band.slice(1)}
              </span>
              <span style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Min</span>
              <input type="number" value={draft[band].min} style={inputStyle} onChange={(e) => patchBand(band, 'min', Number(e.target.value))} />
              <span style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Max</span>
              <input type="number" value={draft[band].max} style={inputStyle} onChange={(e) => patchBand(band, 'max', Number(e.target.value))} />
            </div>
          ))}

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer', marginTop: 4 }}>
            <input
              type="checkbox"
              checked={draft.lowerIsBetter}
              onChange={(e) => onChange({ ...draft, lowerIsBetter: e.target.checked })}
            />
            <span>Lower values are better (e.g. latency, error rate)</span>
          </label>
        </>
      )}
    </div>
  );
}

// ── Main Panel ─────────────────────────────────────────────────────────────────

export function WidgetStudioPanel({ widget, onChange }: WidgetStudioPanelProps) {
  const [tab, setTab] = useState<StudioTab>('metric');

  const patch = (p: Partial<Widget>) => onChange(p);

  const tabStyle = (id: StudioTab): React.CSSProperties => ({
    padding: '8px 14px', border: 'none', background: 'none', cursor: 'pointer',
    fontSize: 12, fontWeight: tab === id ? 700 : 500, whiteSpace: 'nowrap',
    color: tab === id ? '#60a5fa' : 'var(--vf-text-secondary)',
    borderBottom: `2px solid ${tab === id ? '#60a5fa' : 'transparent'}`,
    transition: 'all 0.15s',
  });

  const labelStyle: React.CSSProperties = { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--vf-text-muted)', display: 'block', marginBottom: 4 };
  const inputStyle: React.CSSProperties = { width: '100%', padding: '7px 10px', borderRadius: 6, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-surface)', color: 'var(--vf-text-primary)', fontSize: 13, boxSizing: 'border-box' };

  return (
    <div style={{ border: '1px solid var(--vf-border-subtle)', borderRadius: 10, overflow: 'hidden', background: 'var(--vf-surface)' }}>
      {/* Tab bar */}
      <div style={{ display: 'flex', borderBottom: '1px solid var(--vf-border-subtle)', overflowX: 'auto', flexShrink: 0 }}>
        {(['metric', 'formula', 'thresholds', 'layout'] as StudioTab[]).map((id) => (
          <button key={id} onClick={() => setTab(id)} style={tabStyle(id)}>
            {id.charAt(0).toUpperCase() + id.slice(1)}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>

        {/* Metric Tab */}
        {tab === 'metric' && (
          <>
            <div>
              <label style={labelStyle}>Metric Name</label>
              <select value={widget.metricName ?? ''} onChange={(e) => patch({ metricName: e.target.value || undefined })} style={inputStyle}>
                <option value="">— Select metric —</option>
                {NMS_MEASURES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Dataset</label>
              <input type="text" value={widget.dataset ?? ''} onChange={(e) => patch({ dataset: e.target.value || undefined })} placeholder="e.g. fleet, site-MH01" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Grain</label>
              <select value={widget.grain ?? ''} onChange={(e) => patch({ grain: (e.target.value as Widget['grain']) || null })} style={inputStyle}>
                <option value="">Inherit from dashboard</option>
                <option value="15min">15 Minutes</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
          </>
        )}

        {/* Formula Tab */}
        {tab === 'formula' && (
          <FormulaBuilder
            value={widget.formula ?? ''}
            onChange={(v) => patch({ formula: v })}
          />
        )}

        {/* Thresholds Tab */}
        {tab === 'thresholds' && (
          <ThresholdBandsEditor
            value={widget.thresholds ?? null}
            onChange={(v) => patch({ thresholds: v })}
          />
        )}

        {/* Layout Tab */}
        {tab === 'layout' && (
          <>
            <div>
              <label style={labelStyle}>Weight (column span: 1–4)</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="range" min={1} max={4} step={1}
                  value={widget.weight ?? 1}
                  onChange={(e) => patch({ weight: Number(e.target.value) as Widget['weight'] })}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--vf-text-primary)', minWidth: 24, textAlign: 'center' }}>
                  {widget.weight ?? 1}
                </span>
              </div>
            </div>
            <div>
              <label style={labelStyle}>Layout Type</label>
              <select value={widget.layoutType ?? 'chart'} onChange={(e) => patch({ layoutType: e.target.value as Widget['layoutType'] })} style={inputStyle}>
                <option value="single_value">Single Value</option>
                <option value="table">Table</option>
                <option value="chart">Chart</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Date Range</label>
              <input type="text" value={widget.dateRange ?? ''} onChange={(e) => patch({ dateRange: e.target.value || null })} placeholder="e.g. last-7d, 2026-01-01/2026-01-31" style={inputStyle} />
            </div>

            {/* REQ-06: Table column management with up/down reordering */}
            {(widget.layoutType ?? 'chart') === 'table' && (
              <div>
                <label style={labelStyle}>Table Columns</label>
                <div style={{ fontSize: 11, color: 'var(--vf-text-muted)', marginBottom: 6 }}>
                  Add columns, name them, and reorder with ↑ ↓.
                </div>
                {((widget as unknown as Record<string, unknown>).tableColumns as TableColumn[] | undefined ?? []).map((col, idx, arr) => (
                  <div key={col.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                    <input
                      type="text"
                      value={col.label}
                      onChange={(e) => {
                        const cols = [...arr];
                        cols[idx] = { ...col, label: e.target.value };
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      placeholder="Column name"
                      style={{ flex: 1, ...inputStyle, padding: '5px 8px', fontSize: 12 }}
                    />
                    <select
                      value={col.measure ?? ''}
                      onChange={(e) => {
                        const cols = [...arr];
                        cols[idx] = { ...col, measure: e.target.value || undefined };
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      style={{ width: 140, ...inputStyle, padding: '5px 6px', fontSize: 11 }}
                    >
                      <option value="">— measure —</option>
                      {NMS_MEASURES.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <select
                      value={col.groupLevel ?? '0'}
                      onChange={(e) => {
                        const cols = [...arr];
                        cols[idx] = { ...col, groupLevel: Number(e.target.value) };
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      title="Group level (0 = data, 1 = first grouping level, 2 = second…)"
                      style={{ width: 90, ...inputStyle, padding: '5px 6px', fontSize: 11 }}
                    >
                      <option value="0">Data</option>
                      <option value="1">Group L1</option>
                      <option value="2">Group L2</option>
                      <option value="3">Group L3</option>
                    </select>
                    {/* Up / Down arrows — REQ-06 column reordering */}
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => {
                        const cols = [...arr];
                        [cols[idx - 1], cols[idx]] = [cols[idx], cols[idx - 1]];
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      title="Move up"
                      style={{ background: 'none', border: '1px solid var(--vf-border-subtle)', borderRadius: 4, cursor: idx === 0 ? 'default' : 'pointer', padding: '3px 6px', color: idx === 0 ? 'var(--vf-text-dim)' : 'var(--vf-text-secondary)', fontSize: 11 }}
                    >↑</button>
                    <button
                      type="button"
                      disabled={idx === arr.length - 1}
                      onClick={() => {
                        const cols = [...arr];
                        [cols[idx], cols[idx + 1]] = [cols[idx + 1], cols[idx]];
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      title="Move down"
                      style={{ background: 'none', border: '1px solid var(--vf-border-subtle)', borderRadius: 4, cursor: idx === arr.length - 1 ? 'default' : 'pointer', padding: '3px 6px', color: idx === arr.length - 1 ? 'var(--vf-text-dim)' : 'var(--vf-text-secondary)', fontSize: 11 }}
                    >↓</button>
                    <button
                      type="button"
                      onClick={() => {
                        const cols = arr.filter((_, i) => i !== idx);
                        patch({ tableColumns: cols } as Partial<Widget>);
                      }}
                      title="Remove column"
                      style={{ background: 'none', border: 'none', color: 'var(--vf-danger)', cursor: 'pointer', fontSize: 14, padding: '2px 4px' }}
                    >×</button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const existing = ((widget as unknown as Record<string, unknown>).tableColumns as TableColumn[] | undefined ?? []);
                    patch({ tableColumns: [...existing, { id: `col-${Date.now()}`, label: '', groupLevel: 0 }] } as Partial<Widget>);
                  }}
                  style={{ fontSize: 11, padding: '4px 10px', borderRadius: 5, background: 'var(--vf-accent-subtle)', color: 'var(--vf-accent)', border: '1px solid rgba(99,102,241,0.3)', cursor: 'pointer', fontWeight: 600 }}
                >
                  + Add Column
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
