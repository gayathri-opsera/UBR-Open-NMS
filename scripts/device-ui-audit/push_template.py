"""Save a template export (templates/*.json) into the live NMS template it came from, publish it, and read it back to prove the NMS now holds it.
The Node View renders the template stored in the NMS, not the file, so editing the file alone changes nothing on screen.

usage:  NMS_PASSWORD=... python3 push_template.py templates/UBR655_default_UI.json [templates/UBR660_default_UI.json ...]
        (NMS_USER defaults to admin, NMS_URL to http://localhost:5173)   Add --check to compare only, writing nothing."""
import json, os, sys, urllib.request, urllib.error
URL = os.environ.get('NMS_URL', 'http://localhost:5173') + '/api/v1'
args = [a for a in sys.argv[1:] if not a.startswith('--')]; CHECK = '--check' in sys.argv
def call(m, u, b=None, tok=None):
    h = {'content-type': 'application/json'}
    if tok: h['Authorization'] = 'Bearer ' + tok
    r = urllib.request.Request(URL + u, method=m, data=json.dumps(b).encode() if b is not None else None, headers=h)
    try: return json.load(urllib.request.urlopen(r, timeout=90))
    except urllib.error.HTTPError as e: sys.exit(f'{m} {u} -> {e.code} {e.read()[:200]!r}')
pw = os.environ.get('NMS_PASSWORD') or sys.exit('set NMS_PASSWORD')
tok = call('POST', '/auth/login', {'username': os.environ.get('NMS_USER', 'admin'), 'password': pw})['data']['accessToken']
live = call('GET', '/ui-builder/descriptors', tok=tok)['data']
shape = lambda d: sorted((s.get('uiPage'), s.get('uiParent'), s.get('uiTab'), tuple(f.get('label') for f in s['fields'])) for s in d['sections'])
for path in args:
    f = json.load(open(path)); did = f['descriptorId']
    same = [x for x in live if x.get('descriptorId', x.get('id')) == did]
    if len(same) != 1:
        sys.exit(f"{path}: the NMS has no template with id {did} (it has {[x.get('descriptorId', x.get('id')) for x in live]}); fix that first")
    if same[0].get('screenName') != f['screenName']:
        print(f"{path}: note - the NMS template is named '{same[0].get('screenName')}' (file: '{f['screenName']}'); matched by id, the name is left as it is")
    cur = call('GET', f'/ui-builder/descriptors/{did}', tok=tok)['data']
    print(path, '| NMS copy', 'already matches' if shape(cur) == shape(f) else 'DIFFERS from the file')
    if CHECK: continue
    call('PUT', f'/ui-builder/descriptors/{did}', {'sections': f['sections'], 'selectedObjects': f.get('selectedObjects', cur.get('selectedObjects')),
                                                   'deviceUi': f.get('deviceUi'), 'layoutMode': f.get('layoutMode', 'device')}, tok)
    call('POST', f'/ui-builder/descriptors/{did}/publish', {}, tok)
    back = call('GET', f'/ui-builder/descriptors/{did}', tok=tok)['data']
    ok = shape(back) == shape(f)
    print('  saved + published; read back:', 'MATCHES the file' if ok else 'DOES NOT MATCH'); ok or sys.exit(1)
