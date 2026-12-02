"""Add a first 'Summary' tab to Quick Start that shows the same cards as the Summary landing page (copies; the Summary page itself is untouched).
usage: python3 add_summary_to_quickstart.py templates/UBR655_default_UI.json [...]   (idempotent)"""
import copy, json, sys, uuid
for path in sys.argv[1:]:
    d = json.load(open(path)); S = d['sections']
    S[:] = [s for s in S if not (s.get('uiPage') == 'Quick Start' and s.get('uiTab') == 'Summary')]
    src = [s for s in S if s.get('uiPage') == 'Summary']
    new = []
    for s in src:
        c = copy.deepcopy(s); c.pop('_id', None)
        c['sectionId'] = 's_' + uuid.uuid4().hex[:8]
        c.update({'uiPage': 'Quick Start', 'uiParent': 'Quick Start', 'uiTab': 'Summary', 'uiTitle': 'Quick Start'})
        new.append(c)
    first = next(i for i, s in enumerate(S) if s.get('uiPage') == 'Quick Start')
    S[first:first] = new
    for i, s in enumerate(S): s['order'] = i
    json.dump(d, open(path, 'w'), indent=2)
    print(path, 'Quick Start tabs:', list(dict.fromkeys(s['uiTab'] for s in S if s.get('uiPage') == 'Quick Start')))
