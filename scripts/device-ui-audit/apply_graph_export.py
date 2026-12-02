"""Each Monitor > Graphs chart exports its own stored data (CSV and Excel buttons on the graph): sets `export: {formats: [csv, xlsx]}` on every chart
of the template. Idempotent.  usage: python3 apply_graph_export.py templates/X.json ..."""
import json, sys
for path in sys.argv[1:]:
    d = json.load(open(path)); n = 0
    for s in d['sections']:
        for c in (s.get('uiCharts') or {}).get('charts', []):
            c['export'] = {'formats': ['csv', 'xlsx']}; n += 1
    json.dump(d, open(path, 'w'), indent=2); print(path, n, 'charts')
