/**
 * aiInsights.api.ts — WO-071
 *
 * API functions for AI-generated network insights, predictions, and self-healing.
 */
import { apiClient } from './client';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface AiInsight {
  id: string;
  deviceId: string;
  deviceSerialNumber: string;
  insightType: 'prediction' | 'deviation' | 'self_healing';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  metric: string;
  predictedBreachAt?: string;
  generatedAt: string;
  archivedAt?: string;
  status: 'active' | 'archived';
}

export interface FetchInsightsParams {
  status?: 'active' | 'archived';
  severity?: 'info' | 'warning' | 'critical';
  deviceId?: string;
  insightType?: AiInsight['insightType'];
}

export interface PredictionAccuracy {
  hitRatePct: number;
  missRatePct: number;
  expiredPct: number;
  totalPredictions: number;
}

// WO-076: Self-healing suggestion
export interface SelfHealingSuggestion {
  id: string;
  deviceId: string;
  deviceSerialNumber: string;
  actionDescription: string;
  reasoning: string;
  createdAt: string;
  status: 'pending' | 'approved' | 'rejected';
}

// WO-077/WO-078: Self-healing action (auto-execute or executed)
export interface SelfHealingAction {
  id: string;
  deviceId: string;
  deviceSerialNumber: string;
  actionDescription: string;
  status: 'pending' | 'executed' | 'cancelled' | 'failed';
  scheduledAt?: string;
  executedAt?: string;
  outcome?: string;
  autoExecuteAfter?: string; // ISO timestamp for auto-execute countdown
}

// ── API Functions ─────────────────────────────────────────────────────────────

/** Fetch AI insights with optional filters. */
export async function fetchInsights(params: FetchInsightsParams = {}): Promise<AiInsight[]> {
  const res = await apiClient.get<AiInsight[]>('/ai/insights', { params });
  return Array.isArray(res.data) ? res.data : [];
}

/** Archive a single insight. */
export async function archiveInsight(id: string): Promise<AiInsight> {
  const res = await apiClient.put<AiInsight>(`/ai/insights/${id}/archive`);
  return res.data;
}

/** Fetch prediction accuracy summary. WO-070 */
export async function fetchPredictionAccuracy(): Promise<PredictionAccuracy> {
  const res = await apiClient.get<PredictionAccuracy>('/ai/prediction-accuracy');
  return res.data;
}

/** Fetch pending self-healing suggestions (suggest-only mode). WO-076 */
export async function fetchSelfHealingSuggestions(): Promise<SelfHealingSuggestion[]> {
  const res = await apiClient.get<SelfHealingSuggestion[]>('/ai/self-healing/suggestions');
  return Array.isArray(res.data) ? res.data : [];
}

/** Approve a self-healing suggestion. WO-076 */
export async function approveSuggestion(id: string): Promise<SelfHealingSuggestion> {
  const res = await apiClient.post<SelfHealingSuggestion>(`/ai/self-healing/suggestions/${id}/approve`);
  return res.data;
}

/** Reject a self-healing suggestion. WO-076 */
export async function rejectSuggestion(id: string): Promise<SelfHealingSuggestion> {
  const res = await apiClient.post<SelfHealingSuggestion>(`/ai/self-healing/suggestions/${id}/reject`);
  return res.data;
}

/** Cancel an auto-execute action before it runs. WO-077 */
export async function cancelAction(id: string): Promise<SelfHealingAction> {
  const res = await apiClient.delete<SelfHealingAction>(`/ai/self-healing/actions/${id}/cancel`);
  return res.data;
}

/** Fetch executed self-healing action history. WO-078 */
export async function fetchActionHistory(status?: 'executed' | 'cancelled' | 'failed'): Promise<SelfHealingAction[]> {
  const res = await apiClient.get<SelfHealingAction[]>('/ai/self-healing/actions', {
    params: status ? { status } : {},
  });
  return Array.isArray(res.data) ? res.data : [];
}

/** Fetch pending auto-execute actions. WO-077 */
export async function fetchPendingActions(): Promise<SelfHealingAction[]> {
  const res = await apiClient.get<SelfHealingAction[]>('/ai/self-healing/actions', {
    params: { status: 'pending' },
  });
  return Array.isArray(res.data) ? res.data : [];
}
