"""Quick Start as the device shows it: Summary is the Home page (no side menu item, opened first, the house icon returns to it) and
Quick Start is a tab bar System | Location | Radio 1 | [Radio 2] | 2.4 GHz Radio | Link Statistics | Site Survey, each a form like the device page.
usage: python3 apply_quickstart.py templates/UBR655_default_UI.json 655|660   (edits in place; idempotent)"""
import json, sys, copy, uuid, re
path, MODEL = sys.argv[1], sys.argv[2]
d = json.load(open(path)); S = d['sections']
nid = lambda p: p + uuid.uuid4().hex[:8]

# Home = the old Summary tab
for s in S:
    if s.get('uiPage') in ('Quick Start', 'Summary') and s.get('uiTab') == 'Summary':
        s.update({'uiPage': 'Summary', 'uiParent': 'Summary', 'uiTab': 'Summary', 'uiTitle': 'Summary'})
S[:] = [s for s in S if not (s.get('uiPage') == 'Quick Start')]       # rebuilt below

def src(parent, tab, label, nth=0):
    hits = [f for s in S if s.get('uiParent') == parent and s.get('uiTab') == tab and s.get('uiPage') != 'Summary' for f in s['fields'] if f.get('label') == label]
    return hits[nth] if len(hits) > nth else None

def blank(label, **kw):
    f = {'fieldId': nid('f_'), 'elementType': 'field-label', 'label': label, 'labelLevel': 'field', 'access': 'read-only', 'widget': 'Text value',
         'pollInterval': 30, 'confirmWrite': False, 'valueSource': 'static', 'staticValue': ''}; f.update(kw); return f
def head(label, big=False):
    return {'fieldId': nid('f_'), 'elementType': 'heading' if big else 'sub-heading', 'label': label, 'labelLevel': 'field', 'access': 'read-only', 'widget': 'Text value', 'pollInterval': 30, 'confirmWrite': False}

def build(spec, note=None, title='Quick Start', tab=None, writable=True):
    """spec: list of ('field', parent, tab, label[, {overrides}]) | ('blank', label[, overrides]) | ('head'|'sub', text) — ids inside the section are remapped."""
    out, idmap = [], {}
    for it in spec:
        if it[0] == 'head': out.append(head(it[1], True)); continue
        if it[0] == 'sub': out.append(head(it[1])); continue
        if it[0] == 'blank': out.append(blank(it[1], **(it[2] if len(it) > 2 else {}))); continue
        _, parent, t, label = it[:4]; ov = it[4] if len(it) > 4 else {}
        o = src(parent, t, label, ov.pop('nth', 0))
        if o is None: out.append(blank(label, **ov)); continue
        g = copy.deepcopy(o); g.pop('_id', None); idmap[o['fieldId']] = nid('f_'); g['fieldId'] = idmap[o['fieldId']]
        g.update(ov); g['label'] = ov.get('label', label); out.append(g)
    txt = json.dumps(out)
    for a, b in idmap.items(): txt = txt.replace(a, b)         # dependencies between the cloned fields (Radio Mode → Bandwidth …)
    out = json.loads(txt)
    for i, f in enumerate(out): f['order'] = i; f.pop('_id', None)
    rw = any(f.get('access') == 'read-write' and f.get('valueSource') not in ('static', 'calc') for f in out)
    s = {'sectionId': nid('s_'), 'title': tab, 'columns': 2, 'fullWidth': False, 'pollInterval': 30, 'liveRefreshSeconds': 0,
         'writeMode': 'apply-button' if rw and writable else 'read-only', 'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': tab, 'uiTitle': title, 'uiLayout': 'form', 'fields': out}
    if note: s['uiNote'] = note
    return s

NOTE_R = 'Note:\n1. Special characters (single/double quotes and space) are not allowed for configuration.\n2. Change in Bandwidth reset the Configured channel to default.'
chars = lambda n: {'helpText': f'(1-{n}) characters'}
new = []
new.append(build([
    ('field', 'IP Configuration', '5 GHz Radio', 'Address Type'), ('sub', 'IPv4'),
    ('field', 'IP Configuration', '5 GHz Radio', 'IP Address'), ('field', 'IP Configuration', '5 GHz Radio', 'Subnet Mask'), ('field', 'IP Configuration', '5 GHz Radio', 'Gateway'),
    ('head', 'Full Duplex'), ('blank', 'Full Duplex'), ('blank', 'Transmitter'), ('blank', 'Receiver')],
    note='1. When Full Duplex is enabled with Radio 1 as Transmitter and Radio 2 as Receiver, ensure that the remote link partner device is configured in the reverse direction.', tab='System'))
loc = ('System', 'Location')
new.append(build([
    ('field', *loc, 'BTS ID', {'label': 'CPE ID', **chars(32)}), ('field', *loc, 'Site ID', chars(32)), ('field', *loc, 'Email', chars(255)), ('field', *loc, 'Phone Number', chars(15)),
    ('sub', 'GPS'), ('field', *loc, 'Prioritize actual GPS pulse'),
    ('field', *loc, 'Latitude', {'widget': 'Text input'}), ('field', *loc, 'Longitude', {'widget': 'Text input'}), ('field', *loc, 'Altitude', {'widget': 'Text input', 'helpText': 'meters'}),
    ('field', *loc, 'Distance Units')],
    note='Note:\n1. Special characters (single/double quotes and space) are not allowed for configuration.\n2. Latitude should range between -90 to +90. Ex: 17.431604 N\n3. Longitude should range between -180 to +180. Ex: 78.382536 E\n4. Altitude should be a positive value with three decimal places in meters. Ex: 578.000', tab='Location'))
def radio(n, name, extra6=False):
    p = ('Radio %d' % n, 'Properties')
    spec = [('field', *p, 'Link Type'), ('field', *p, 'Radio Mode'), ('field', *p, 'SSID', chars(32)), ('field', *p, 'Bandwidth', {'nth': 0})]
    if extra6: spec.append(('field', *p, 'Enable 6GHz', {'widget': 'Checkbox'}))
    spec += [('field', *p, 'Configured Channel'), ('field', *p, 'Active Channel')]
    return build(spec, note=NOTE_R, tab=name)
new.append(radio(1, 'Radio 1'))
if MODEL == '655': new.append(radio(2, 'Radio 2', True))
p0 = ('2.4 GHz Radio', 'Properties')
new.append(build([('field', *p0, 'Radio Mode'), ('field', *p0, 'SSID', chars(32)), ('field', *p0, 'Bandwidth', {'nth': 0}), ('field', *p0, 'Active Channel')], note=NOTE_R, tab='2.4 GHz Radio'))

# Link Statistics: the device's columns, in its order (one table; header groups are written into the labels)
L = ('Radio 1 Statistics', 'Link')
cols = [('Radio Index', 'Index'), ('CustomerName', 'System Name'), ('IP Address', 'IP Address'), ('Uptime', 'Uptime (dd:hh:mm:ss)'), ('Local SNR A1', 'Local SNR A1 (dB)'), ('Local SNR A2', 'Local SNR A2 (dB)'), ('Remote SNR A1', 'Remote SNR A1 (dB)'), ('Remote SNR A2', 'Remote SNR A2 (dB)'),
        ('Local Rate', 'Mbps (MCS) Tx'), ('Remote Rate', 'Mbps (MCS) Rx'), ('Out Traffic', 'Throughput (Mbps) Out'), ('In Traffic', 'Throughput (Mbps) In')]
tf = []
for lab, as_label in cols:
    o = src(*L, lab) if lab else None
    if o is None: g = blank(as_label); g['elementType'] = 'table-block'; g['widget'] = 'Data table'
    else: g = copy.deepcopy(o); g.pop('_id', None); g['fieldId'] = nid('f_'); g['label'] = as_label
    tf.append(g)
for i, f in enumerate(tf): f['order'] = i
new.append({'sectionId': nid('s_'), 'title': 'Link Statistics', 'columns': 2, 'fullWidth': True, 'pollInterval': 30, 'liveRefreshSeconds': 0, 'writeMode': 'read-only',
            'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': 'Link Statistics', 'uiTitle': 'Quick Start', 'uiLayout': 'table', 'fields': tf,
            'uiNote': 'Note:\n1. A1: Vertical Polarization, A2: Horizontal Polarization\n2. Entry in red color indicates Firmware version mismatch'})
new.append({'sectionId': nid('s_'), 'title': 'Site Survey', 'columns': 2, 'fullWidth': False, 'pollInterval': 30, 'liveRefreshSeconds': 0, 'writeMode': 'read-only',
            'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': 'Site Survey', 'uiTitle': 'Quick Start', 'uiLayout': 'form', 'fields': [],
            'uiNote': 'Wi-Fi Channel Analyzer: the scan is started on the device UI; it is not available here.'})
S[:] = S + new
# side menu order of the device: Home (landing, no menu item), Quick Start, Wireless, Network, Management, Monitor
PAGES = ['Summary', 'Quick Start', 'Wireless', 'Network', 'Management', 'Monitor']
PAR = {'Wireless': ['Radio 1', 'Radio 2', '2.4 GHz Radio'], 'Network': ['IP Configuration', 'VLAN', 'Ethernet', 'DHCP / Leases'], 'Management': ['System', 'Services', 'Upgrade / Reset'],
       'Monitor': ['Radio 1 Statistics', 'Radio 2 Statistics', '2.4 GHz Statistics', 'Ethernet Statistics', 'Learn Table', 'System Logs', 'System Statistics', 'Tools']}
rk = lambda l, v: l.index(v) if v in l else len(l)
S[:] = [x for _, x in sorted(enumerate(S), key=lambda t: (rk(PAGES, t[1]['uiPage']), rk(PAR.get(t[1]['uiPage'], []), t[1]['uiParent']), t[0]))]
for s in S:
    for i, f in enumerate(s['fields']): f['order'] = i
for i, s in enumerate(S): s['order'] = i
json.dump(d, open(path, 'w'), indent=2, ensure_ascii=False)
print(path, [ (s['uiPage'], s['uiTab']) for s in S if s['uiPage'] in ('Summary', 'Quick Start')][-9:])
