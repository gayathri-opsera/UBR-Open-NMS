"""Usage: NMS_PASSWORD=... python3 apply_view_options.py <descriptorId> [<descriptorId> ...] [--no-backup] [--check]

☰ View Options for the link-statistics tables of a Node View template (Single Radio / Dual Radio), like the device's own
Monitor > Radio page (button toggleDropdown(n) -> .column-menu with one checkbox per data-col key; ticked = column shown).
For each 'table' section that holds link columns (Quick Start > Link Statistics, Monitor > Radio 1 Statistics > Link):
  * the link-table columns the device offers but the table lacked are added (MAC, Distance, RTX, Avg Latency, CPU, Memory ...)
  * every column gets `uiColKey` = the checkbox it follows; the section gets `uiColumnMenu {options:[{key,label,default}]}`
  * Quick Start follows the device's defaults (System Name, IP, Uptime, Per Chain RSSI, Rate, Throughput ticked)
    Monitor > Link: a menu of its own with the link parameters; core ones ticked (System, MAC, IP, Uptime, RSSI, Rate, Throughput, RTX), the rest hidden until ticked.
  * Monitor > Interface: a menu of its own with the interface parameters (packets, throughput, PPS, errors, management frames, ...); core ones ticked.
    Each tab has its own menu and its own saved choice.
Not offered (no per-link SNMP object in the MIB): SINR, Temperature, VLAN (Mgmt ID), Ethernet Status — the device reads those from the remote unit's web API.
Backs the screen up first (a draft copy), saves, republishes; idempotent.  Touches no device.  Admin login: NMS_USER (admin) / NMS_PASSWORD."""
import copy, json, os, sys, urllib.request, uuid

URL = os.environ.get('NMS_URL', 'http://localhost:5173') + '/api/v1'
IDS = [a for a in sys.argv[1:] if not a.startswith('--')]
CHECK = '--check' in sys.argv
if not IDS: sys.exit(__doc__)


def call(m, u, b=None, tok=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    r = urllib.request.Request(URL + u, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    return json.load(urllib.request.urlopen(r, timeout=90))


nid = lambda: 'f_' + uuid.uuid4().hex[:8]
LK = '.1.3.6.1.4.1.14125.123.1.3.3.1'   # link statistics table (index radio.link)
# assoc column -> (mibObject, oid suffix)
C = {1: 'assocRadioIndex', 3: 'assocMAC', 4: 'assocIP', 5: 'assocRemoteLat', 6: 'assocRemoteLong', 7: 'assocLocalLat', 8: 'assocLocalLong',
     9: 'assocRxRate', 10: 'assocTxRate', 11: 'assocRxTput', 12: 'assocTxTput', 13: 'assocLocalSNRA1', 14: 'assocLocalSNRA2',
     15: 'assocRemoteSNRA1', 16: 'assocRemoteSNRA2', 26: 'assocLocalNoiseFloor', 27: 'assocRemoteNoiseFloor', 29: 'assocRemoteCustomername',
     35: 'assocLocalSignalA1', 36: 'assocLocalSignalA2', 37: 'assocRemoteSignalA1', 38: 'assocRemoteSignalA2',
     43: 'assocLocalTotalTxPackets', 44: 'assocLocalTotalRxPackets', 45: 'assocRemoteTotalTxPackets', 46: 'assocRemoteTotalRxPackets',
     47: 'assocLocalRTXPercent', 48: 'assocRemoteRTXPercent', 52: 'assocLinkUptime', 54: 'assocLinkDistance',
     65: 'assocLocalModulationScheme', 66: 'assocRemoteModulationScheme', 67: 'assocRemoteCPUUsage', 68: 'assocRemoteMEMUsage',
     69: 'assocLocalMinLatency', 70: 'assocLocalMaxLatency', 71: 'assocLocalAvgLatency', 72: 'assocLocalCPUUsage', 73: 'assocLocalMemoryUsage',
     74: 'assocRemoteChanUtil', 75: 'assocLocalChanUtil', 76: 'assocTxDropPkts', 77: 'assocRxDropPkts', 80: 'assocRemoteAvgLatency',
     81: 'assocTxDropBytes', 82: 'assocRxDropBytes'}

# the device's menu, in its order: key, checkbox label, columns (assoc column numbers), label of each added column, device default
DEVICE_MENU = [
    ('system', 'System Name', [29], {}, True),
    ('mac', 'MAC Address', [3], {3: 'MAC Address'}, False),
    ('ipaddr', 'IP Address', [4], {}, True),
    ('uptime', 'Uptime', [52], {}, True),
    ('distance', 'Distance (km)', [54], {54: 'Distance (km)'}, False),
    ('snr', 'Per Chain RSSI (dBm)', [13, 14, 15, 16], {}, True),
    ('mbps', 'Rate (Mbps)', [10, 9], {}, True),
    ('thrpt', 'Throughput (Mbps)', [12, 11], {}, True),
    ('rtx', 'RTX (%)', [47, 48], {47: 'Local RTX %', 48: 'Remote RTX %'}, False),
    ('cpu', 'CPU (%)', [72, 67], {72: 'Local CPU Usage', 67: 'Remote CPU Usage'}, False),
    ('mem', 'Memory (%)', [73, 68], {73: 'Local Memory Usage', 68: 'Remote Memory Usage'}, False),
    ('avg_latency', 'Avg Latency (ms)', [71, 80], {71: 'Avg Latency Local', 80: 'Avg Latency Remote'}, False),
]
# Monitor > Link also lists these (no device checkbox) — each gets a checkbox of its own
EXTRA_MENU = [
    ('snr_ratio', 'Per Chain SNR (dB)', [13, 14, 15, 16]), ('noise', 'Noise Floor (dBm)', [26, 27]),
    ('location', 'Latitude / Longitude', [5, 6, 7, 8]), ('packets', 'Total Tx / Rx Packets', [43, 44, 45, 46]),
    ('modulation', 'Modulation Scheme', [65, 66]), ('drops', 'Drops (packets / bytes)', [76, 77, 81, 82]),
    ('chanutil', 'Channel Utilization', [74, 75]), ('latency', 'Min / Max Latency (ms)', [69, 70]),
]
QS_ORDER = [29, 3, 4, 52, 54, 13, 14, 15, 16, 10, 9, 12, 11, 47, 48, 71, 80, 72, 67, 73, 68]   # device column order, Index first


def col_no(f):
    o = f.get('oid') or ''
    return int(o.rsplit('.', 1)[1]) if o.startswith(LK + '.') else None


def new_col(n, label):
    return {'fieldId': nid(), 'elementType': 'table-block', 'label': label, 'labelLevel': 'field', 'mibObject': C[n], 'oid': f'{LK}.{n}', 'syntax': 'STRING',
            'access': 'read-only', 'widget': 'Data table', 'pollInterval': 30, 'confirmWrite': False}


def apply_section(sec, monitor):
    """returns (columns added, columns tagged)"""
    cols = {col_no(f): f for f in sec['fields'] if f.get('elementType') == 'table-block' and col_no(f) is not None}
    key_of = {}
    for key, _label, nums, _names, _d in DEVICE_MENU:
        for n in nums: key_of[n] = key
    if monitor:
        for key, _label, nums in EXTRA_MENU:
            for n in nums: key_of.setdefault(n, key)
        # Monitor lists SNR A1/A2 and RSSI A1/A2: the device's "Per Chain RSSI" is the RSSI pair (35-38); SNR gets its own checkbox
        for n in (35, 36, 37, 38): key_of[n] = 'snr'
        for n in (13, 14, 15, 16): key_of[n] = 'snr_ratio'
    added = 0
    for key, _label, nums, names, _d in DEVICE_MENU:
        for n in nums:
            if n in cols or n not in names: continue
            f = new_col(n, names[n])
            if monitor: sec['fields'].append(f)
            else:  # Quick Start: keep the device's column order
                prev = [m for m in QS_ORDER[:QS_ORDER.index(n)] if m in cols]
                at = next((i + 1 for i, x in enumerate(sec['fields']) if prev and col_no(x) == prev[-1]), len(sec['fields']))
                sec['fields'].insert(at, f)
            cols[n] = f; added += 1
    tagged = 0
    for n, f in cols.items():
        if n in key_of:
            if f.get('uiColKey') != key_of[n]: f['uiColKey'] = key_of[n]; tagged += 1
    for i, f in enumerate(sec['fields']): f['order'] = i
    present = {key_of[n] for n in cols if n in key_of}
    opts = []
    for key, label, _nums, _names, dflt in DEVICE_MENU:
        if key in present: opts.append({'key': key, 'label': label, 'default': (key in MON_DEFAULT) if monitor else dflt})
    if monitor:
        for key, label, _nums in EXTRA_MENU:
            if key in present: opts.append({'key': key, 'label': label, 'default': False})
    sec['uiColumnMenu'] = {'options': opts}
    return added, tagged


MON_DEFAULT = {'system', 'mac', 'ipaddr', 'uptime', 'snr', 'mbps', 'thrpt', 'rtx'}

# Monitor > Interface (wirelessStatsTable, row = radio): column -> checkbox
IFB = '.1.3.6.1.4.1.14125.123.1.3.1.1'
IF_MENU = [  # key, label, columns, default
    ('mac', 'MAC Address', [2], True), ('partners', 'Remote Partners', [3], True),
    ('pk_total', 'Total Tx / Rx Packets', [4, 5], True), ('pk_uni', 'Unicast Tx / Rx Packets', [8, 9], False),
    ('pk_multi', 'Multicast Tx / Rx Packets', [6, 7], False), ('pk_bcast', 'Broadcast Tx / Rx Packets', [32, 33], False),
    ('thrpt', 'Throughput Tx / Rx', [30, 31], True), ('pps', 'Packets per Second Tx / Rx', [34, 35], False),
    ('errors', 'CRC / Frame Errors', [28, 29], True), ('quality', 'RTX % / No Response', [37, 44], False),
    ('chan', 'Channel Utilization / OBSS', [38, 39], False),
    ('mgmt_pkts', 'Management Packets Tx / Rx', [10, 11], False), ('mgmt_beacon', 'Beacons Tx / Rx', [12, 13], False),
    ('mgmt_auth', 'Authentication / De-auth', [14, 15, 16, 17, 18, 19, 20], False), ('mgmt_assoc', 'Association / De-association', [21, 22, 23, 24, 25, 26, 27], False),
]


def apply_interface(sec):
    key_of = {n: k for k, _l, nums, _d in IF_MENU for n in nums}
    tagged = 0
    for f in sec['fields']:
        o = f.get('oid') or ''
        n = int(o.rsplit('.', 1)[1]) if o.startswith(IFB + '.') else None
        if n in key_of and f.get('uiColKey') != key_of[n]: f['uiColKey'] = key_of[n]; tagged += 1
    present = {f.get('uiColKey') for f in sec['fields']}
    sec['uiColumnMenu'] = {'options': [{'key': k, 'label': l, 'default': d} for k, l, _n, d in IF_MENU if k in present]}
    return 0, tagged


pw = os.environ.get('NMS_PASSWORD') or sys.exit('set NMS_PASSWORD')
tok = call('POST', '/auth/login', {'username': os.environ.get('NMS_USER', 'admin'), 'password': pw})['data']['accessToken']
for ID in IDS:
    cur = call('GET', f'/ui-builder/descriptors/{ID}', tok=tok)['data']
    secs = copy.deepcopy(cur['sections'])
    for s in secs:
        if s.get('uiLayout') != 'table': continue
        link = [f for f in s['fields'] if (f.get('oid') or '').startswith(LK + '.')]
        iface = [f for f in s['fields'] if (f.get('oid') or '').startswith(IFB + '.')]
        if iface and s.get('uiPage') == 'Monitor': a, t = apply_interface(s)
        elif link: a, t = apply_section(s, s.get('uiPage') == 'Monitor')
        else: continue
        print(f"{cur['screenName']} / {s['uiPage']} > {s['uiParent']} > {s['uiTab']}: +{a} columns, {t} tagged, menu = {[o['key'] for o in s['uiColumnMenu']['options']]}")
    if CHECK: continue
    if '--no-backup' not in sys.argv:
        bk = call('POST', '/ui-builder/descriptors', {'screenName': cur['screenName'] + ' (backup before view options)', 'deviceProfile': cur.get('deviceProfile'), 'vendor': cur.get('vendor'),
             'productFamily': cur.get('productFamily'), 'mibModule': cur.get('mibModule'), 'sections': cur['sections'], 'deviceUi': cur.get('deviceUi'),
             'selectedObjects': cur.get('selectedObjects', []), 'layoutMode': 'device'}, tok)['data']
        print('backup draft:', bk['descriptorId'][:8], bk['status'])
    call('PUT', f'/ui-builder/descriptors/{ID}', {'sections': secs, 'layoutMode': 'device'}, tok)
    p = call('POST', f'/ui-builder/descriptors/{ID}/publish', {}, tok)['data']
    print('published:', p['status'], p.get('layoutMode'))
