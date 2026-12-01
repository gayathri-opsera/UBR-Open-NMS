"""Device-verified template changes (2026-12-01): IP Configuration, VLAN per mode, Ethernet, General NMS servers, Logging, Location, GPS, Compass,
SNMP headings, Management > Upgrade / Reset.  usage: python3 apply_changes_dec01.py templates/X.json ...   (idempotent; backups are taken by hand)
Facts come from the live UBR655 pages (GET only) and from the page's own JS: VLAN fields per mode, IPv4/IPv6 blocks per Address Type."""
import json, sys, uuid, copy

def fid(): return 'f_' + uuid.uuid4().hex[:8]
def F(label, oid=None, widget='Text input', **kw):
    f = {'fieldId': fid(), 'elementType': 'field-label', 'label': label, 'labelLevel': 'field', 'widget': widget, 'pollInterval': 30, 'confirmWrite': False,
         'access': 'read-write' if oid and widget != 'Text value' else 'read-only'}
    if oid: f['oid'] = oid
    f.update(kw); return f
def H(label, level='sub-heading'):
    return {'fieldId': fid(), 'elementType': level, 'label': label, 'labelLevel': level, 'widget': 'Text value', 'access': 'read-only', 'pollInterval': 30, 'confirmWrite': False}
def renum(sec):
    for i, f in enumerate(sec['fields']): f['order'] = i
def by(S, parent, tab): return [s for s in S if s.get('uiParent') == parent and s.get('uiTab') == tab]
def fld(sec, label): return next((f for f in sec['fields'] if f['label'] == label), None)
def when(field, **c): return {'field': field['fieldId'], **c}

def run(path):
    d = json.load(open(path)); S = d['sections']; log = []
    # ---- IP Configuration
    for s in by(S, 'IP Configuration', '5 GHz Radio'):
        if fld(s, 'MTU'): continue
        addr = fld(s, 'Address Type')
        s['fields'] = [x for x in s['fields'] if x['label'] in ('Address Type',)] + [
            F('MTU', '.1.3.6.1.4.1.14125.123.1.1.5.3', mibObject='ethernetMTU', syntax='INTEGER', helpText='(1500-9000) Bytes', minValue=1500, maxValue=9000),
            F('Mgmt VLAN ID', '.1.3.6.1.4.1.14125.123.1.1.4.18.1.11.1', mibObject='vlanTblMgmtId', syntax='INTEGER', helpText='(1-4094)')]
        old = {x['label']: x for x in json.load(open(path))['sections'][S.index(s)]['fields']}
        v4 = [H('IPv4')] + [old[k] for k in ('IP Address', 'Subnet Mask', 'Gateway')]
        v6 = [H('IPv6')] + [old[k] for k in ('IP Address (IPv6)', 'Gateway (IPv6)')]
        v6[1]['label'] = 'IP Address'; v6[2]['label'] = 'Gateway'
        for x in v4: x['uiShowWhen'] = [when(addr, **{'in': ['static', 'dhcp']})]
        for x in v6: x['uiShowWhen'] = [when(addr, **{'in': ['static', 'dhcpv6']})]
        for x in v4[1:] + v6[1:]:
            if x['label'] in ('IP Address', 'Subnet Mask', 'Gateway') and x in v4: pass
        s['fields'] += v4 + v6; renum(s); s['lazyLoad'] = True; log.append('ip5')
    for s in by(S, 'IP Configuration', '2.4 GHz Radio'):
        s['fields'] = [F('IP Address', '.1.3.6.1.4.1.14125.123.1.1.6.5.1', 'Text value', mibObject='network24IPAddress', syntax='IPADDRESS'),
                       F('Subnet Mask', '.1.3.6.1.4.1.14125.123.1.1.6.5.2', 'Text value', mibObject='network24NetMask', syntax='IPADDRESS')]
        s['title'] = 'IP Configuration'; s['writeMode'] = 'read-only'; s['lazyLoad'] = True; renum(s); log.append('ip24')
    # ---- VLAN: the fields each mode shows (from the device page's own JS)
    for s in by(S, 'VLAN', 'Radio 1') + by(S, 'VLAN', 'Radio 2'):
        if fld(s, 'Translate VLAN'): continue
        idx = '1' if s['uiTab'] == 'Radio 1' else '2'; base = '.1.3.6.1.4.1.14125.123.1.1.4.18.1.'
        mode = fld(s, 'Mode'); keep = {x['label']: x for x in s['fields']}
        tr = F('Translate VLAN', base + '12.' + idx, 'Dropdown', mibObject='vlanTblTranslateId', syntax='INTEGER', enumMap={'0': 'Disable', '1': 'Enable'})
        trid = F('Translate VLAN Id', base + '13.' + idx, mibObject='vlanTblTvlanId', syntax='INTEGER', helpText='(1-4094)')
        acc, topt = keep['Access VLAN ID'], keep['Trunk Option']
        acc['helpText'] = '(1-4094)'
        acc['uiShowWhen'] = [when(mode, **{'in': ['1']})]
        tr['uiShowWhen'] = [when(mode, **{'in': ['2']})]
        trid['uiShowWhen'] = [when(mode, **{'in': ['2']}), when(tr, **{'in': ['1']})]
        topt['uiShowWhen'] = [when(mode, **{'in': ['2', '3']})]
        lst = keep['Trunk VLAN ID']; lst['uiShowWhen'] = [when(mode, **{'in': ['2', '3']}), when(topt, **{'in': ['1']})]
        dele = keep['Trunk VLAN ID Delete']
        sv, svt = keep['SVLAN ID'], keep['SVLAN EtherType']
        for x in (sv, svt): x['uiShowWhen'] = [when(mode, **{'in': ['3']})]
        sv['helpText'] = '(1-4094)'
        s['fields'] = [mode, acc, tr, trid, topt, lst, dele, sv, svt]; renum(s); s['lazyLoad'] = True; log.append('vlan' + idx)
    # ---- Ethernet: speed / duplex only
    for s in S:
        if s.get('uiParent') == 'Ethernet':
            s['fields'] = [f for f in s['fields'] if f['label'] != 'MTU']; renum(s); s['lazyLoad'] = True
    # ---- System > General: NMS servers
    for s in by(S, 'System', 'General'):
        if fld(s, 'NMS Server 1'): continue
        s['fields'] += [H('NMS Servers', 'heading'),
            F('NMS Server 1', '.1.3.6.1.4.1.14125.123.1.2.13.13.1.2.1', mibObject='snmpTrapHostIP', syntax='IPADDRESS'),
            F('NMS Server 2', '.1.3.6.1.4.1.14125.123.1.2.13.13.1.2.2', mibObject='snmpTrapHostIP', syntax='IPADDRESS')]
        s['uiNote'] = 'A maximum of 2 NMS Server entries can be added.'; s['lazyLoad'] = True; renum(s)
    # ---- System > Logging
    logs = by(S, 'System', 'Logging')
    keep = next((s for s in logs if s['fields']), None)
    for s in logs:
        if s is not keep and not s['fields']: S.remove(s); log.append('rm-empty-logging')
    if keep and not any(f['elementType'] == 'heading' for f in keep['fields']):
        fs = {f['label']: f for f in keep['fields']}; ip = next(f for f in keep['fields'] if 'IP' in f['label']); port = next(f for f in keep['fields'] if 'Port' in f['label'])
        st = next(f for f in keep['fields'] if f['label'].startswith('Status')); iv = next(f for f in keep['fields'] if f['label'].startswith('Interval'))
        ip['label'] = 'Server IP Address'; port['label'] = 'Server Port'; st['label'] = 'Status'; st['widget'] = 'Dropdown'; st['enumMap'] = {'0': 'Disable', '1': 'Enable'}
        iv['label'] = 'Interval'; iv['helpText'] = '(0-60 min)'
        keep['fields'] = [H('System Log', 'heading'), ip, port, H('Temperature Log', 'heading'), st, iv]; keep['lazyLoad'] = True; renum(keep)
    # ---- System > Location
    for s in by(S, 'System', 'Location'):
        if fld(s, 'Distance Units') and fld(s, 'Distance Units')['widget'] == 'Dropdown': continue
        i = next((i for i, f in enumerate(s['fields']) if f['label'] == 'Prioritize actual GPS pulse'), None)
        if i is None: continue
        s['fields'].insert(i, H('GPS'))
        fld(s, 'Prioritize actual GPS pulse')['widget'] = 'Checkbox'
        du = fld(s, 'Distance Units'); du['widget'] = 'Dropdown'; du['enumMap'] = {'0': 'km', '1': 'miles'}
        fld(s, 'Altitude')['helpText'] = 'meters'
        s['uiNote'] = '1. Special characters not allowed for configuration.\n2. Latitude range -90 to +90\n3. Longitude range -180 to +180\n4. Altitude must be positive with 3 decimal places'
        s['lazyLoad'] = True; renum(s)
    # ---- System > GPS: GNSS Status first, all read-only
    for s in by(S, 'System', 'GPS'):
        g = fld(s, 'GNSS Status')
        if not g: continue
        s['fields'].remove(g); s['fields'].insert(0, g)
        for f in s['fields']: f['widget'] = 'Text value'; f['access'] = 'read-only'
        s['writeMode'] = 'read-only'; renum(s)
    # ---- System > Compass: Status dropdown (the device keeps no OID for it)
    for s in by(S, 'System', 'Compass'):
        st = fld(s, 'Status')
        if not st: continue
        st['widget'] = 'Dropdown'; st['enumMap'] = {'0': 'Disable', '1': 'Enable'}; s['uiNote'] = 'Start Calibration is a device action and is not available from the NMS.'
    # ---- Services > SNMP: the device's two groups
    for s in by(S, 'Services', 'SNMP'):
        if any(f['elementType'] == 'heading' for f in s['fields']): continue
        fl = s['fields']; i3 = next(i for i, f in enumerate(fl) if f['label'] == 'Status')
        fl.insert(i3, H('V3', 'heading')); fl.insert(0, H('V1/V2C', 'heading'))
        for f in fl:
            if f['label'] in ('Auth Passphrase', 'Privacy Passphrase'): f['widget'] = 'Text input'
        renum(s)
    # ---- Management > Upgrade / Reset (the device's tabs are HTTP and Reset)
    if not by(S, 'Upgrade / Reset', 'Reset'):
        tmpl = (by(S, 'Services', 'SSH') or by(S, 'Services', 'SNMP'))[0]
        def sec(tab, title, fields, note=None):
            n = copy.deepcopy({k: v for k, v in tmpl.items() if k not in ('_id', 'fields')})
            n.update({'sectionId': 'sec_' + uuid.uuid4().hex[:8], 'title': title, 'uiParent': 'Upgrade / Reset', 'uiTab': tab, 'uiTitle': title, 'fields': fields, 'writeMode': 'read-only'})
            if note: n['uiNote'] = note
            renum(n); return n
        at = max(i for i, s in enumerate(S) if s['uiPage'] == 'Management') + 1
        S.insert(at, sec('Reset', 'Reset', [H('Factory reset the configuration of device', 'sub-heading'), H('Reset Parameters', 'sub-heading'),
            ],
            'Display only: the NMS does not perform a factory reset. Use the device UI.'))
        S.insert(at, sec('HTTP', 'Backup / Restore', [H('Backup / Restore', 'sub-heading')], 'Backup, restore and firmware upgrade use file transfer on the device UI and are not available from the NMS.'))
        log.append('upgrade-reset')
    # ---- order: keep the sections in menu order, then renumber
    for i, s in enumerate(S): s['order'] = i
    json.dump(d, open(path, 'w'), indent=2, ensure_ascii=False); print(path, log)

for p in sys.argv[1:]: run(p)
