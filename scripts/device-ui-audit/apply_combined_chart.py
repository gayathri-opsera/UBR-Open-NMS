"""Appends a "Combined View" multi-Y-axis graph to every Monitor > Graphs section (after the individual graphs): Tx/Rx throughput (left, Mbps),
latency (right, ms), drop frames (left2), RTX / channel utilisation / CPU / memory (right2, %).  Idempotent (replaces an existing 'combined' chart).
Parameter names are the template's real ones (assocLocalCPUUsage, assocLocalMemoryUsage).   usage: python3 apply_combined_chart.py templates/X.json ..."""
import json, sys
S = lambda p, l, u, a, **k: {'param': p, 'label': l, 'unit': u, 'axis': a, **k}
COMBINED = {'id': 'combined', 'title': 'Combined View', 'multiAxis': True, 'decimals': 2, 'series': [
    S('wirelessStatsTxThroughput', 'Tx Throughput', 'Mbps', 'left'), S('wirelessStatsRxThroughput', 'Rx Throughput', 'Mbps', 'left'),
    S('assocLocalAvgLatency', 'Avg Latency', 'ms', 'right', perLink=True), S('assocLocalMinLatency', 'Min Latency', 'ms', 'right', perLink=True), S('assocLocalMaxLatency', 'Max Latency', 'ms', 'right', perLink=True),
    S('assocTxDropPkts', 'Drop (DL)', 'frames', 'left2', perLink=True), S('assocRxDropPkts', 'Drop (UL)', 'frames', 'left2', perLink=True),
    S('wirelessStatsRTXPercent', 'RTX %', '%', 'right2'), S('assocLocalChanUtil', 'Chan Util (Local)', '%', 'right2', perLink=True),
    S('assocLocalCPUUsage', 'CPU', '%', 'right2', perLink=True), S('assocLocalMemoryUsage', 'Memory', '%', 'right2', perLink=True)],
    'export': {'formats': ['csv', 'xlsx']}}
for path in sys.argv[1:]:
    d = json.load(open(path))
    for s in d['sections']:
        if s.get('uiPage') == 'Monitor' and s.get('uiTab') == 'Graphs' and s.get('uiCharts'):
            have = {f['mibObject'] for f in s['fields']}
            miss = [x['param'] for x in COMBINED['series'] if x['param'] not in have]
            if miss: sys.exit(f"{path}: {s['uiParent']} has no field for {miss}")
            ch = [c for c in s['uiCharts']['charts'] if c['id'] != 'combined']
            s['uiCharts']['charts'] = ch + [json.loads(json.dumps(COMBINED))]
            print(path, s['uiParent'], [c['id'] for c in s['uiCharts']['charts']][-3:])
    json.dump(d, open(path, 'w'), indent=2)
