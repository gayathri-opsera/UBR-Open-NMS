"""Put the side menu of a default screen in the device's order (Wireless, Network, Management, Monitor; sub menus as the device lists them).
usage: python3 reorder_menu.py <descriptorId>   Needs login.json."""
import json, sys, urllib.request
T = json.load(open('login.json'))['data']['accessToken']
ID = sys.argv[1]
def call(m, u, b=None):
    r = urllib.request.Request('http://localhost:5173/api/v1/ui-builder' + u, method=m, data=json.dumps(b).encode() if b is not None else None,
                               headers={'Authorization': 'Bearer ' + T, 'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(r, timeout=90))['data']
PAGES = ['Summary', 'Quick Start', 'Wireless', 'Network', 'Management', 'Monitor']
PARENTS = {
    'Wireless': ['Radio 1', 'Radio 2', '2.4 GHz Radio'],
    'Network': ['IP Configuration', 'VLAN', 'Ethernet', 'DHCP / Leases'],
    'Management': ['System', 'Services', 'Upgrade / Reset'],
    'Monitor': ['Radio 1 Statistics', 'Radio 2 Statistics', '2.4 GHz Statistics', 'Ethernet Statistics', 'Learn Table', 'System Logs', 'System Statistics', 'Tools'],
}
def rank(lst, v): return lst.index(v) if v in lst else len(lst)
cur = call('GET', '/descriptors/' + ID)
secs = cur['sections']
key = lambda iv: (rank(PAGES, iv[1].get('uiPage')), rank(PARENTS.get(iv[1].get('uiPage'), []), iv[1].get('uiParent')), iv[0])
ordered = [s for _, s in sorted(enumerate(secs), key=key)]
for i, s in enumerate(ordered): s['order'] = i
call('PUT', '/descriptors/' + ID, {'sections': ordered, 'selectedObjects': cur.get('selectedObjects'), 'deviceUi': cur.get('deviceUi'), 'layoutMode': 'device'})
call('POST', '/descriptors/' + ID + '/publish', {})
seen = []
for s in ordered:
    p = (s.get('uiPage'), s.get('uiParent'))
    if p not in seen: seen.append(p)
print(cur['screenName'], seen)
