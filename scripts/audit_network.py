#!/usr/bin/env python3
"""Network surface inventory; outputs metadata only, never source/keys/full URLs.
Static scanning is not a HAR: patterns in comments/strings may be counted.
"""
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
ROOT = Path(__file__).resolve().parent.parent
VENDOR = {'app.js', 'highlight.js', 'katex.js', 'lottie.min.js'}
patterns = {'fetch': r'\bfetch\s*\(', 'xhr': r'\bXMLHttpRequest\b',
            'beacon': r'\bsendBeacon\s*\(', 'websocket': r'\bnew\s+WebSocket\s*\(',
            'eventsource': r'\bnew\s+EventSource\s*\(', 'serviceWorker': r'\bserviceWorker\b'}
def audit():
    files = [ROOT / 'index.html', ROOT / 'aop-entry.html']
    files += sorted((ROOT / 'assets/js').glob('*.js'))
    files += sorted((ROOT / 'assets/css').glob('*.css'))
    rows = []
    for path in files:
        text = path.read_text()
        counts = {k: len(re.findall(v, text)) for k, v in patterns.items()}
        refs = {k: len(re.findall(v, text, re.I)) for k, v in {
            'scriptTags': r'<script\b[^>]*\bsrc=', 'stylesheetLinks': r'<link\b[^>]*rel=["\x27]stylesheet',
            'cssURLs': r'url\(', 'preloadLinks': r'<link\b[^>]*rel=["\x27]preload'}.items()}
        hosts = sorted({urlsplit(m).hostname for m in re.findall(r'https?://[^\s"\x27`<>\\)]+', text) if urlsplit(m).hostname not in {'www.w3.org', 'react.dev'}})
        if any(counts.values()) or any(refs.values()) or hosts:
            rows.append({'file': str(path.relative_to(ROOT)), 'calls': counts, 'resourceReferences': refs,
                         'externalHostsMentioned': hosts, 'bundledOrVendor': path.name in VENDOR})
    return {'scope': 'both active HTML entrypoints, all assets/js/*.js and assets/css/*.css; excludes protected legacy HTML/data and archived zip',
            'warning': 'Static reference counts, not runtime requests. Browser speech, image/video, CSS fonts and script injection also use network; browser/CDN caching changes totals.',
            'filesScanned': len(files), 'surfaces': rows}
if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    result = json.dumps(audit(), indent=2, ensure_ascii=False) + '\n'
    if args.write:
        (ROOT / 'docs/reports/network-inventory.json').write_text(result)
    else:
        print(result, end='')
