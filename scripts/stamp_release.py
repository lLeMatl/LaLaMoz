#!/usr/bin/env python3
"""Stamp only staged deployment files, never source files or credentials."""
import json
from pathlib import Path
import re
import sys

def stamp(directory, version):
    if not re.fullmatch(r'[a-f0-9]{40}', version):
        raise ValueError('Expected a full git commit SHA')
    root = Path(directory)
    for name in ('index.html', 'aop-entry.html'):
        path = root / name
        source = path.read_text()
        source, count = re.subn(r'(<meta name="aop-release" content=")[^"]*("\s*/?>)', lambda m: m[1] + version + m[2], source)
        if count != 1:
            raise ValueError('Missing or duplicate release marker in ' + name)
        path.write_text(source)
    data = root / 'assets/data/release.json'
    data.parent.mkdir(parents=True, exist_ok=True)
    data.write_text(json.dumps({'version': version}) + '\n')

if __name__ == '__main__':
    stamp(sys.argv[1], sys.argv[2])
