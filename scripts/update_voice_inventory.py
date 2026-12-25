#!/usr/bin/env python3
"""Generate a non-secret lexical inventory. No source text is printed to logs.
This is documentation, NEVER an execution allow-list. Dynamic labels use the DOM.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets/data/voice-inventory.json'
# reply-lang.js is the language policy (stopword lists, language names), not UI vocabulary.
EXCLUDED = {'index-25-1.html', 'voice-inventory.json', 'reply-lang.js'}
paths = [*ROOT.glob('*.html'), *ROOT.glob('assets/js/*.js')]
terms = {}
for path in sorted(paths):
    if path.name in EXCLUDED:
        continue
    source = path.read_text(encoding='utf-8')
    # Static literal vocabulary only: never serialize arbitrary source or ASCII secrets.
    for match in re.finditer(r'''(["'`])([^"'`\n\\]{1,100})\1''', source):
        text = match[2].strip()
        if not re.search('[\u0600-\u06ff]', text):
            continue
        if re.search(r'[<>{}=;]|[A-Za-z0-9_-]{24,}', text):
            continue
        terms.setdefault(text, set()).add(str(path.relative_to(ROOT)))
commands = (ROOT / 'assets/js/voice-commands.js').read_text()
sections = {}
for name in ('routes', 'actions'):
    block = commands.split('export const ' + name + '={', 1)[1].split('\n};', 1)[0]
    sections[name] = dict(re.findall(r"'([^']+)'\s*:\s*'([^']+)'", block))
payload = {
    'version': 1,
    'scope': 'Static Persian literals (labels, fields, options, messages and domain terms), not an executable allow-list. Dynamic user labels are discovered from visible DOM at runtime. Recognition is bounded, not arbitrary natural-language understanding.',
    **sections,
    'subroutes': {name: {'route': route, 'view': view} for name, route, view in re.findall(r"'([^']+)':\{route:'([^']+)',view:'([^']+)'\}", commands.split('export const subroutes=', 1)[1].split(';', 1)[0])},
    'grammarSource': 'assets/js/voice-vocabulary.js',
    'terms': [{'text': text, 'sources': sorted(sources)} for text, sources in sorted(terms.items())],
}
content = json.dumps(payload, ensure_ascii=False, indent=2) + '\n'
if '--check' in sys.argv:
    if not OUT.exists() or OUT.read_text() != content:
        raise SystemExit('Voice inventory stale: run python3 scripts/update_voice_inventory.py')
else:
    OUT.write_text(content)
print(f'Voice inventory: {len(terms)} static terms; {len(sections["routes"])} section aliases; {len(sections["actions"])} command aliases.')
