"""Monitor > Statistics > Graphs like SkyPoint's node-view Graphs tab: Throughput, Latency, RTX, Channel Utilization, Drop Frames,
Interference, CPU, Memory first (in SkyPoint's order), then the charts that were already there (packets, errors, link SNR).
Every series is an existing OID of the UBR MIB (statistics table .1.3.1.1.N, link table .1.3.3.1.N); the fields are copied from the
Link / Interface tables so the charted parameters keep their current OID mapping.   usage: python3 apply_skypoint_graphs.py templates/X.json ...  (idempotent)"""
import copy, json, sys, uuid
S_ = lambda param, label, **k: {'param': param, 'label': label, **k}
NEW = [  # id, title, unit, decimals, series
    ('latency', 'Latency', 'ms', 1, [S_('assocLocalAvgLatency', 'Avg', perLink=True), S_('assocLocalMinLatency', 'Min', perLink=True), S_('assocLocalMaxLatency', 'Max', perLink=True)]),
    ('chanutil', 'Channel Utilization', '%', 0, [S_('assocLocalChanUtil', 'Local', perLink=True), S_('assocRemoteChanUtil', 'Remote', perLink=True)]),
    ('dropframes', 'Drop Frames', 'frames', 0, [S_('assocTxDropPkts', 'Local (DL)', perLink=True), S_('assocRxDropPkts', 'Remote (UL)', perLink=True)]),
    ('interference', 'Interference', '%', 0, [S_('wirelessStatsOBSS', 'Interference')]),
    ('cpu', 'CPU', '%', 0, [S_('assocLocalCPUUsage', 'Local', perLink=True), S_('assocRemoteCPUUsage', 'Remote', perLink=True)]),
    ('memory', 'Memory', '%', 0, [S_('assocLocalMemoryUsage', 'Local', perLink=True), S_('assocRemoteMEMUsage', 'Remote', perLink=True)]),
]
ORDER = ['throughput', 'latency', 'rtx', 'chanutil', 'dropframes', 'interference', 'cpu', 'memory', 'packets', 'unicast', 'multicast', 'broadcast', 'errors', 'snr']
for path in sys.argv[1:]:
    d = json.load(open(path)); S = d['sections']
    pool = {f['mibObject']: f for s in S if s.get('uiPage') == 'Monitor' and s.get('uiTab') != 'Graphs' for f in s['fields'] if f.get('mibObject') and f.get('oid')}
    for g in [s for s in S if s.get('uiPage') == 'Monitor' and s.get('uiTab') == 'Graphs']:
        have = {f['mibObject'] for f in g['fields']}
        charts = {c['id']: c for c in g['uiCharts']['charts']}
        for cid, title, unit, dec, series in NEW:
            charts[cid] = {'id': cid, 'title': title, 'unit': unit, 'decimals': dec, 'series': series}
            for sr in series:
                if sr['param'] in have: continue
                src = pool.get(sr['param']) or sys.exit(f"{path}: no field with OID for {sr['param']}")
                f = copy.deepcopy(src); f.pop('_id', None); f['fieldId'] = 'f_' + uuid.uuid4().hex[:8]; f['elementType'] = 'table-block'; f['widget'] = 'Data table'
                g['fields'].append(f); have.add(sr['param'])
        g['uiCharts']['charts'] = [charts[i] for i in ORDER if i in charts]
        for i, f in enumerate(g['fields']): f['order'] = i
        print(path, g['uiParent'], [c['id'] for c in g['uiCharts']['charts']], len(g['fields']), 'fields')
    json.dump(d, open(path, 'w'), indent=2)
