import json
import re
from pathlib import Path
root = Path(__file__).resolve().parents[2]
ref = root / 'docs/api'
spec = json.loads((ref / 'openapi.json').read_text())
collection = json.loads((ref / 'MarketSphere.postman_collection.json').read_text())
assert spec['openapi'].startswith('3.')
expected = set()
for path, methods in spec['paths'].items():
    for method, op in methods.items():
        expected.add((method.upper(), '/api/v1' + path))
        assert op['responses']
        assert set(re.findall(r'\{(\w+)\}', path)) == {p['name'] for p in op.get('parameters', []) if p['in'] == 'path'}
actual = {(x['request']['method'], re.sub(r'\{\{(\w+)\}\}', r'{\1}', x['request']['url'].replace('{{baseUrl}}','/api/v1'))) for folder in collection['item'] for x in folder['item']}
assert expected == actual, (expected-actual, actual-expected)
tools = json.loads((ref/'agent-tools.json').read_text())
assert {t['name'] for t in tools} == {'search_catalog','get_my_cart'}
assert all(t['annotations']['readOnlyHint'] for t in tools)
print(f'Contract inventory: {len(expected)} operations; {len(tools)} read-only tools')
