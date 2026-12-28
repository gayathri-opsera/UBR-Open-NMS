/**
 * aiInsights.mocks.ts — WO-071
 *
 * Sample AI insight objects for unit tests and component development.
 */
import type { AiInsight } from './aiInsights.api';

export const mockAiInsights: AiInsight[] = [
  {
    id: 'insight-001',
    deviceId: 'dev-bts-001',
    deviceSerialNumber: 'BTS-A60-001',
    insightType: 'prediction',
    severity: 'warning',
    title: 'High CPU utilization predicted within 2 hours',
    body: 'Based on current trend, CPU utilization on BTS-A60-001 is projected to exceed 90% within 2 hours. Consider load balancing or traffic offloading.',
    metric: 'cpu_utilization',
    predictedBreachAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    generatedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    status: 'active',
  },
  {
    id: 'insight-002',
    deviceId: 'dev-cpe-042',
    deviceSerialNumber: 'CPE-A61-042',
    insightType: 'deviation',
    severity: 'critical',
    title: 'RSSI below acceptable threshold',
    body: 'Signal strength (RSSI) for CPE-A61-042 has dropped to -85 dBm, well below the -75 dBm threshold. Physical inspection or antenna re-alignment recommended.',
    metric: 'rssi',
    generatedAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    status: 'active',
  },
  {
    id: 'insight-003',
    deviceId: 'dev-bts-007',
    deviceSerialNumber: 'BTS-A60-007',
    insightType: 'self_healing',
    severity: 'info',
    title: 'Auto-restarted SNMP agent after repeated timeouts',
    body: 'The SNMP agent on BTS-A60-007 was automatically restarted after 3 consecutive polling timeouts. The device is now responding normally.',
    metric: 'availability_pct',
    generatedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    status: 'active',
  },
];
