/**
 * V2AiInsightsPage.tsx — WO-045 / WO-070 / WO-071 / WO-075 / WO-076 / WO-077 / WO-078
 *
 * AI-powered network insights: predictions, deviations, self-healing suggestions and history.
 *
 * Tabs:
 *  1. Insights        — list of active/archived insights with filters
 *  2. Predictions     — prediction accuracy + countdown timers (WO-070 / WO-075)
 *  3. Self-Healing History — approved/rejected suggestions + action history (WO-076/WO-077/WO-078)
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '../components/common/Badge';
import { Button } from '../components/common/Button';
import { LoadingState, EmptyState } from '../components/common/States';
import { useToast } from '../components/common/Toast';
import {
  fetchInsights, archiveInsight,
  fetchPredictionAccuracy,
  fetchSelfHealingSuggestions, approveSuggestion, rejectSuggestion,
  cancelAction, fetchActionHistory, fetchPendingActions,
} from '../../api/aiInsights.api';
import type {
  AiInsight, PredictionAccuracy, FetchInsightsParams,
  SelfHealingSuggestion, SelfHealingAction,
} from '../../api/aiInsights.api';

type AiTab = 'insights' | 'predictions' | 'self-healing';

// ── Helpers ───────────────────────────────────────────────────────────────────

function severityVariant(s: AiInsight['severity']): 'danger' | 'warning' | 'default' {
  if (s === 'critical') return 'danger';
  if (s === 'warning')  return 'warning';
  return 'default';
}

function insightTypeLabel(t: AiInsight['insightType']): string {
  if (t === 'prediction')   return '🔮 Prediction';
  if (t === 'deviation')    return '📉 Deviation';
  if (t === 'self_healing') return '🔧 Self-Healing';
  return t;
}

function formatCountdown(targetIso: string): string {
  const diffMs = new Date(targetIso).getTime() - Date.now();
  if (diffMs <= 0) return 'Breach imminent';
  const h = Math.floor(diffMs / 3_600_000);
  const m = Math.floor((diffMs % 3_600_000) / 60_000);
  return `Breach predicted in ${h}h ${m}m`;
}

function actionStatusVariant(s: SelfHealingAction['status']): 'success' | 'default' | 'danger' {
  if (s === 'executed')  return 'success';
  if (s === 'failed')    return 'danger';
  return 'default';
}

// ── Tab Components ────────────────────────────────────────────────────────────

// ── WO-071: Insights Tab ──────────────────────────────────────────────────────
function InsightsTab() {
  const { addToast } = useToast();
  const [insights, setInsights]       = useState<AiInsight[]>([]);
  const [loading, setLoading]         = useState(true);
  const [filterStatus, setFilterStatus] = useState<FetchInsightsParams['status']>('active');
  const [filterSeverity, setFilterSeverity] = useState<FetchInsightsParams['severity'] | ''>('');

  const load = useCallback(() => {
    setLoading(true);
    const params: FetchInsightsParams = {};
    if (filterStatus)   params.status   = filterStatus;
    if (filterSeverity) params.severity = filterSeverity as FetchInsightsParams['severity'];
    fetchInsights(params)
      .then(setInsights)
      .catch(() => addToast('Failed to load insights', 'error'))
      .finally(() => setLoading(false));
  }, [filterStatus, filterSeverity, addToast]);

  useEffect(load, [load]);

  const handleArchive = async (id: string) => {
    try {
      await archiveInsight(id);
      setInsights((prev) => prev.filter((i) => i.id !== id));
      addToast('Insight archived', 'success');
    } catch { addToast('Failed to archive insight', 'error'); }
  };

  const selectStyle: React.CSSProperties = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--vf-border-subtle)', background: 'var(--vf-surface)', color: 'var(--vf-text-primary)', fontSize: 12 };

  return (
    <>
      {/* Filters */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
        <select value={filterStatus ?? ''} onChange={(e) => setFilterStatus((e.target.value as FetchInsightsParams['status']) || undefined)} style={selectStyle}>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="">All</option>
        </select>
        <select value={filterSeverity} onChange={(e) => setFilterSeverity(e.target.value as FetchInsightsParams['severity'] | '')} style={selectStyle}>
          <option value="">All severities</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="info">Info</option>
        </select>
        <Button variant="ghost" size="sm" onClick={load}>↻ Refresh</Button>
        <span style={{ fontSize: 12, color: 'var(--vf-text-muted)', marginLeft: 'auto' }}>{insights.length} insight{insights.length !== 1 ? 's' : ''}</span>
      </div>

      {loading ? <LoadingState label="Loading insights…" /> : insights.length === 0 ? (
        <EmptyState title="No insights" description="No AI insights match the current filters." icon={<span>🔮</span>} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {insights.map((ins) => (
            <div key={ins.id} style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 10, padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                <Badge variant={severityVariant(ins.severity)}>{ins.severity.toUpperCase()}</Badge>
                <span style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>{insightTypeLabel(ins.insightType)}</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--vf-text-primary)', flex: 1 }}>{ins.title}</span>
                <span style={{ fontSize: 11, color: 'var(--vf-text-dim)', flexShrink: 0 }}>
                  {new Date(ins.generatedAt).toLocaleString()}
                </span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--vf-text-secondary)', margin: 0, lineHeight: 1.5 }}>{ins.body}</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontFamily: 'var(--vf-font-mono)', color: 'var(--vf-accent)' }}>{ins.deviceSerialNumber}</span>
                <span style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>metric: {ins.metric}</span>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  {ins.status === 'active' && (
                    <Button variant="ghost" size="sm" onClick={() => handleArchive(ins.id)}>Archive</Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ── WO-070 / WO-075: Predictions Tab ─────────────────────────────────────────
function PredictionsTab() {
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [accuracy, setAccuracy]     = useState<PredictionAccuracy | null>(null);
  const [predictions, setPredictions] = useState<AiInsight[]>([]);
  const [loading, setLoading]       = useState(true);
  const [now, setNow]               = useState(Date.now());

  // Live countdown — tick every minute
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetchPredictionAccuracy().catch(() => null),
      fetchInsights({ insightType: 'prediction', status: 'active' }),
    ]).then(([acc, preds]) => {
      setAccuracy(acc);
      setPredictions(preds);
    }).catch(() => addToast('Failed to load predictions', 'error'))
      .finally(() => setLoading(false));
  }, [addToast]);

  if (loading) return <LoadingState label="Loading predictions…" />;

  return (
    <>
      {/* WO-070: Prediction Accuracy Card */}
      {accuracy && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 12, marginBottom: 20 }}>
          <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#22c55e' }}>{accuracy.hitRatePct.toFixed(1)}%</div>
            <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Hit Rate</div>
          </div>
          <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#ef4444' }}>{accuracy.missRatePct.toFixed(1)}%</div>
            <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Miss Rate</div>
          </div>
          <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: '#f59e0b' }}>{accuracy.expiredPct.toFixed(1)}%</div>
            <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Expired</div>
          </div>
          <div style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 8, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--vf-text-primary)' }}>{accuracy.totalPredictions}</div>
            <div style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>Total Predictions</div>
          </div>
        </div>
      )}

      {/* WO-075: Predictions list with countdown */}
      {predictions.length === 0 ? (
        <EmptyState title="No active predictions" description="AI is monitoring your network for predictive insights." icon={<span>🔮</span>} />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {predictions.map((pred) => (
            <div key={pred.id} style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 10, padding: '14px 18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
                <Badge variant={severityVariant(pred.severity)}>{pred.severity.toUpperCase()}</Badge>
                <span style={{ flex: 1, fontWeight: 700, fontSize: 13, color: 'var(--vf-text-primary)' }}>{pred.title}</span>
                {/* WO-075: Countdown timer */}
                {pred.predictedBreachAt && (
                  <span
                    key={now} // re-render when now ticks
                    style={{ fontSize: 12, fontWeight: 600, color: '#f59e0b', background: 'rgba(245,158,11,0.1)', borderRadius: 5, padding: '3px 8px', flexShrink: 0 }}
                  >
                    ⏱ {formatCountdown(pred.predictedBreachAt)}
                  </span>
                )}
              </div>
              <p style={{ fontSize: 12, color: 'var(--vf-text-secondary)', margin: '0 0 8px', lineHeight: 1.5 }}>{pred.body}</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontFamily: 'var(--vf-font-mono)', color: 'var(--vf-accent)' }}>{pred.deviceSerialNumber}</span>
                <span style={{ fontSize: 11, color: 'var(--vf-text-muted)' }}>metric: {pred.metric}</span>
                {/* WO-075: View KPI drilldown link */}
                <div style={{ marginLeft: 'auto' }}>
                  <Button
                    variant="ghost" size="sm"
                    onClick={() => navigate(`/v2/kpi/drilldown?deviceId=${encodeURIComponent(pred.deviceId)}&metric=${encodeURIComponent(pred.metric)}`)}
                  >
                    📊 View KPI
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ── WO-076 / WO-077 / WO-078: Self-Healing History Tab ───────────────────────
function SelfHealingTab() {
  const { addToast } = useToast();
  const [suggestions, setSuggestions]       = useState<SelfHealingSuggestion[]>([]);
  const [pendingActions, setPendingActions] = useState<SelfHealingAction[]>([]);
  const [history, setHistory]               = useState<SelfHealingAction[]>([]);
  const [loading, setLoading]               = useState(true);
  const [approving, setApproving]           = useState<string | null>(null);
  const [now, setNow]                       = useState(Date.now());

  // Live countdown tick
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      fetchSelfHealingSuggestions().catch(() => []),
      fetchPendingActions().catch(() => []),
      fetchActionHistory('executed').catch(() => []),
    ]).then(([sugg, pending, hist]) => {
      setSuggestions(sugg);
      setPendingActions(pending);
      setHistory(hist);
    }).catch(() => addToast('Failed to load self-healing data', 'error'))
      .finally(() => setLoading(false));
  }, [addToast]);

  useEffect(load, [load]);

  const handleApprove = async (id: string) => {
    setApproving(id);
    try {
      await approveSuggestion(id);
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
      addToast('Suggestion approved', 'success');
    } catch { addToast('Failed to approve suggestion', 'error'); }
    finally { setApproving(null); }
  };

  const handleReject = async (id: string) => {
    setApproving(id);
    try {
      await rejectSuggestion(id);
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
      addToast('Suggestion rejected', 'success');
    } catch { addToast('Failed to reject suggestion', 'error'); }
    finally { setApproving(null); }
  };

  const handleCancel = async (actionId: string) => {
    try {
      await cancelAction(actionId);
      setPendingActions((prev) => prev.filter((a) => a.id !== actionId));
      addToast('Action cancelled', 'success');
    } catch { addToast('Failed to cancel action', 'error'); }
  };

  if (loading) return <LoadingState label="Loading self-healing data…" />;

  return (
    <>
      {/* WO-077: Auto-execute banner if any pending actions have autoExecuteAfter */}
      {pendingActions.length > 0 && (
        <div style={{ padding: '12px 16px', background: 'rgba(99,102,241,0.08)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 8, marginBottom: 16, fontSize: 13 }}>
          <strong style={{ color: '#a78bfa' }}>⚡ Auto-Execute mode is active.</strong>
          <span style={{ color: 'var(--vf-text-secondary)', marginLeft: 6 }}>
            Actions will be executed automatically after 10 minutes unless cancelled.
          </span>
        </div>
      )}

      {/* WO-076: Pending suggestions (suggest-only mode) */}
      {suggestions.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px', color: 'var(--vf-text-primary)' }}>
            Pending Approvals ({suggestions.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {suggestions.map((s) => (
              <div key={s.id} style={{ background: 'var(--vf-surface)', border: '1px solid var(--vf-border-subtle)', borderRadius: 10, padding: '14px 18px' }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>{s.deviceSerialNumber}</div>
                <div style={{ fontSize: 13, color: 'var(--vf-text-primary)', marginBottom: 4 }}>{s.actionDescription}</div>
                <div style={{ fontSize: 12, color: 'var(--vf-text-muted)', marginBottom: 10, fontStyle: 'italic' }}>Reasoning: {s.reasoning}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    variant="primary" size="sm"
                    loading={approving === s.id}
                    onClick={() => handleApprove(s.id)}
                    style={{ background: '#22c55e', border: 'none' }}
                  >
                    ✓ Approve
                  </Button>
                  <Button
                    size="sm"
                    loading={approving === s.id}
                    onClick={() => handleReject(s.id)}
                    style={{ background: '#ef4444', color: '#fff', border: 'none', fontWeight: 600 }}
                  >
                    ✕ Reject
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* WO-077: Pending auto-execute actions with countdown */}
      {pendingActions.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px', color: 'var(--vf-text-primary)' }}>
            Pending Auto-Execute Actions
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pendingActions.map((action) => {
              const autoAt = action.autoExecuteAfter;
              const diffMs = autoAt ? new Date(autoAt).getTime() - now : 0;
              const mins = Math.max(0, Math.floor(diffMs / 60_000));
              const secs = Math.max(0, Math.floor((diffMs % 60_000) / 1000));
              return (
                <div key={action.id} style={{ background: 'var(--vf-surface)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 10, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--vf-text-primary)' }}>{action.deviceSerialNumber}</div>
                    <div style={{ fontSize: 12, color: 'var(--vf-text-secondary)' }}>{action.actionDescription}</div>
                  </div>
                  {autoAt && (
                    <span key={now} style={{ fontSize: 12, fontWeight: 600, color: '#a78bfa', background: 'rgba(99,102,241,0.1)', borderRadius: 5, padding: '3px 8px', flexShrink: 0 }}>
                      ⏱ {mins}:{String(secs).padStart(2, '0')} until auto-execute
                    </span>
                  )}
                  <Button variant="danger" size="sm" onClick={() => handleCancel(action.id)}>Cancel</Button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* WO-078: Executed action history */}
      <div>
        <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px', color: 'var(--vf-text-primary)' }}>
          Executed Action History
        </h3>
        {history.length === 0 ? (
          <EmptyState title="No executed actions" description="Self-healing actions will appear here after execution." icon={<span>🔧</span>} />
        ) : (
          <div style={{ overflowX: 'auto', border: '1px solid var(--vf-border-subtle)', borderRadius: 10 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--vf-surface)' }}>
                  {['Device', 'Action', 'Status', 'Executed At', 'Outcome'].map((h) => (
                    <th key={h} style={{ padding: '10px 14px', textAlign: 'left', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--vf-text-muted)', borderBottom: '1px solid var(--vf-border-subtle)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map((a) => (
                  <tr key={a.id} style={{ borderBottom: '1px solid var(--vf-border-subtle)' }}>
                    <td style={{ padding: '9px 14px', fontFamily: 'var(--vf-font-mono)', fontSize: 12, color: 'var(--vf-accent)' }}>{a.deviceSerialNumber}</td>
                    <td style={{ padding: '9px 14px', fontSize: 12, color: 'var(--vf-text-primary)' }}>{a.actionDescription}</td>
                    <td style={{ padding: '9px 14px' }}>
                      <Badge variant={actionStatusVariant(a.status)}>{a.status}</Badge>
                    </td>
                    <td style={{ padding: '9px 14px', color: 'var(--vf-text-muted)', fontSize: 12 }}>
                      {a.executedAt ? new Date(a.executedAt).toLocaleString() : '—'}
                    </td>
                    <td style={{ padding: '9px 14px', color: 'var(--vf-text-secondary)', fontSize: 12 }}>{a.outcome ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function V2AiInsightsPage() {
  const [tab, setTab] = useState<AiTab>('insights');

  const TAB_LABELS: Record<AiTab, string> = {
    insights:      'Insights',
    predictions:   'Predictions',
    'self-healing': 'Self-Healing History',
  };

  return (
    <div className="vf-page">
      <div className="vf-page-header">
        <h1 className="vf-page-title">AI Insights</h1>
      </div>

      {/* Tab bar */}
      <div style={{ display: 'flex', background: 'var(--vf-surface)', borderBottom: '1px solid rgba(77,158,255,0.1)', marginBottom: 24, marginLeft: -28, marginRight: -28, paddingLeft: 28, overflowX: 'auto', flexShrink: 0 }}>
        {(['insights', 'predictions', 'self-healing'] as AiTab[]).map((id) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            style={{
              padding: '10px 16px', border: 'none', background: 'none', cursor: 'pointer',
              fontSize: 13, fontWeight: tab === id ? 700 : 500, whiteSpace: 'nowrap',
              color: tab === id ? '#60a5fa' : 'rgba(255,255,255,0.75)',
              borderBottom: tab === id ? '2px solid #60a5fa' : '2px solid transparent',
              transition: 'color 0.15s',
            }}
          >
            {TAB_LABELS[id]}
          </button>
        ))}
      </div>

      {tab === 'insights'      && <InsightsTab />}
      {tab === 'predictions'   && <PredictionsTab />}
      {tab === 'self-healing'  && <SelfHealingTab />}
    </div>
  );
}
