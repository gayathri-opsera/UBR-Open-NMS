"""Template changes of 2026-11-30 (see the commit message): versionLine, Quick Start tabs, trimmed Radio Properties / DDRS, no Radio 1 DCS.
usage: python3 apply_changes_nov30.py templates/UBR655_default_UI.json 655|660   (edits the file in place; take a backup first)"""
import json, sys, copy, uuid
path, MODEL = sys.argv[1], sys.argv[2]
d = json.load(open(path)); S = d['sections']
nid = lambda p: p + uuid.uuid4().hex[:8]

# ---- 1. header versionLine
ins = [('fw_rel', '3', '0'), ('fw_maj', '4', '0'), ('fw_min', '5', '0'), ('fw_buildno', '7', '1212' if MODEL == '655' else '183'), ('sn', '1', '2411XC813HCK' if MODEL == '655' else '2641XCT0026K')]
d['deviceUi']['sources']['versionLine'] = {'kind': 'template', 'template': '{fw_rel}.{fw_maj}.{fw_min}-{fw_buildno} SNo. {sn}',
    'inputs': [{'name': n, 'oid': f'.1.3.6.1.4.1.14125.123.1.2.3.{k}', 'sample': v} for n, k, v in ins]}

def sec(parent, tab): return [s for s in S if s.get('uiParent') == parent and s.get('uiTab') == tab]
def find(parent, tab, label):
    for s in sec(parent, tab):
        for f in s['fields']:
            if f.get('label') == label: return f
def anywhere(label, prefer):
    for p, t in prefer:
        f = find(p, t, label)
        if f: return f
    for s in S:
        for f in s['fields']:
            if f.get('label') == label and f.get('oid'): return f
def clone(f, label):
    if f is None:   # no OID known: keep the row, empty
        return {'fieldId': nid('f_'), 'elementType': 'field-label', 'label': label, 'labelLevel': 'field', 'access': 'read-only', 'widget': 'Text value',
                'pollInterval': 30, 'confirmWrite': False, 'valueSource': 'static', 'staticValue': ''}
    g = copy.deepcopy(f); g['fieldId'] = nid('f_'); g.pop('_id', None)
    for k in ('uiShowWhen', 'optionsBy', 'optionsFrom', 'uiOptions'): g.pop(k, None)
    g['access'] = 'read-only'
    if g.get('widget') in ('Dropdown', 'Text input', 'Checkbox', 'Toggle'): g['widget'] = 'Text value'
    return g

# ---- 2. Quick Start tabs (built from the full template, before fields are removed below)
def qs(tab, labels, prefer):
    fields = []
    for lab in labels:
        fields.append(clone(anywhere(lab, prefer), lab))
    for i, f in enumerate(fields): f['order'] = i
    return {'sectionId': nid('s_'), 'title': tab, 'columns': 2, 'fullWidth': False, 'pollInterval': 30, 'liveRefreshSeconds': 0, 'writeMode': 'read-only',
            'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': tab, 'uiTitle': tab, 'uiLayout': 'card', 'uiColumn': 'left', 'fields': fields}
new = [
    qs('System', ['Address Type', 'IP Address', 'Subnet Mask', 'Gateway', 'Full Duplex', 'Transmitter', 'Receiver'],
       [('IP Configuration', '5 GHz Radio'), ('Ethernet', 'LAN 1'), ('System', 'General')]),
    qs('Location', ['CPE ID', 'Site ID', 'Email', 'Phone Number', 'Prioritize actual GPS pulse', 'Latitude', 'Longitude', 'Altitude', 'Distance Units'],
       [('System', 'Location'), ('System', 'GPS')]),
    qs('Radio 1', ['Link Type', 'Radio Mode', 'SSID', 'Active Channel'], [('Radio 1', 'Properties')]),
]
if MODEL == '655':
    new.append(qs('Radio 2', ['Link Type', 'Radio Mode', 'SSID', 'Bandwidth', 'Enable 6GHz', 'Configured Channel', 'Active Channel'], [('Radio 2', 'Properties')]))
new.append(qs('2.4 GHz Radio', ['Radio Mode', 'SSID', 'Bandwidth', 'Active Channel'], [('2.4 GHz Radio', 'Properties')]))
link = None
for s in sec('Radio 1 Statistics', 'Link'):
    link = copy.deepcopy(s)
if link:   # same OIDs and widgets as Monitor > Radio 1 Statistics > Link
    link['sectionId'] = nid('s_'); link.pop('_id', None)
    link.update({'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': 'Link Statistics', 'uiTitle': 'Link Statistics'})
    for f in link['fields']: f['fieldId'] = nid('f_'); f.pop('_id', None)
    new.append(link)
new.append({'sectionId': nid('s_'), 'title': 'Site Survey', 'columns': 2, 'fullWidth': False, 'pollInterval': 30, 'liveRefreshSeconds': 0, 'writeMode': 'read-only',
            'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': 'Site Survey', 'uiTitle': 'Site Survey', 'uiLayout': 'card', 'uiColumn': 'left', 'fields': []})
# after the Summary sections
last = max(i for i, s in enumerate(S) if s.get('uiPage') == 'Quick Start' and s.get('uiTab') == 'Summary')
S[last + 1:last + 1] = new

# ---- 3 / 4. Properties: remove rows the device page does not show
R1 = {'OFDMA', 'Country', 'Maximum SUs', 'Supported Bandwidths', 'Supported Channels', 'Intra Cell Blocking', 'Beacon Interval', 'DL/UL Ratio'}
R2 = R1 - {'Intra Cell Blocking'}
for s in S:
    if s.get('uiTab') == 'Properties' and s.get('uiParent') in ('Radio 1', 'Radio 2'):
        drop = R1 if s['uiParent'] == 'Radio 1' else R2
        s['fields'] = [f for f in s['fields'] if f.get('label') not in drop]
    # ---- 5. DDRS/ATPC: no ATPC Status
    if s.get('uiTab') == 'DDRS/ATPC':
        s['fields'] = [f for f in s['fields'] if f.get('label') != 'ATPC Status']
# ---- 6. Radio 1 has no DCS tab
S[:] = [s for s in S if not (s.get('uiParent') == 'Radio 1' and s.get('uiTab') == 'DCS')]

for s in S:
    for i, f in enumerate(s['fields']): f['order'] = i
for i, s in enumerate(S): s['order'] = i
json.dump(d, open(path, 'w'), indent=2, ensure_ascii=False)
print(path, len(S), 'sections')
