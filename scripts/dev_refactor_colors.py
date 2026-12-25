#!/usr/bin/env python3
"""One-off refactor helper: rewrite literal theme colours onto the palette contract.

Dry run by default; pass --write to apply. Every decision is printed.

Protected regions (left byte-identical):
  * @media print blocks                — the printable report must stay paper-white
  * runs of .hljs rules                — bundled code-highlighting convention
  * @layer theme { … } token block     — compiled Tailwind contract, themed in appearance.css
"""
import re, sys, colorsys, collections

WRITE = '--write' in sys.argv
FILES = [a for a in sys.argv[1:] if not a.startswith('--')] or [
    'assets/css/app.css', 'assets/css/quick-access.css', 'assets/css/workout.css',
    'assets/css/commitment.css', 'assets/css/voice-control.css', 'assets/css/arman.css',
    'assets/css/calm-controls.css']

FG_PROPS = {'color', 'outline-color', 'fill', 'stroke', 'caret-color', 'text-decoration-color'}
BG_PROPS = ('background',)
SKIP_PROPS = {'box-shadow', 'text-shadow', 'filter', 'backdrop-filter', 'mask', 'clip-path',
              'content', 'grid-template-areas'}

TEXT_INK = {'e6f1ff', 'eafcff', 'dfeaff', 'e6edf7', 'ffffff', 'fff', 'e8f7ff', 'dbe7fb', 'cbd8ee',
            'c3d3e2', 'c5d4e1', 'cbdbe8', 'cbd9e7', 'c2d4e6', 'b9cbdc', 'b9cae0', 'b9cbe0',
            'b9c9df', 'bdcddd', 'b6c7de', 'b3ccde', 'aebed5', 'adc4d5', 'acc2d7', 'c9d0e0',
            'f4f6fb', 'abb2bf', 'cfe0f7'}
TEXT_MUTE = {'8aa0bf', '8da2bd', '91a7bd', '8ea1bc', '8fa2bd', '8fa4c0', '9aabc3', '9cb1ce',
             '9fb6cb', 'a8b6ca', 'a7bbce', 'a8b8d2', 'a8bad0', 'a9bdce', 'a9bad1', 'a8bdcf',
             'a8bfd3', 'afbdd2', 'adbed0', 'a4b8cc', 'a6c0d0', 'a6bbcd', 'a6bcd0', '9db4d8',
             'bfa571', '8e97ac', 'a1a9b8'}
TEXT_FAINT = {'7d90b0', '7d93b0', '8193ac', '72849e', '71839f', '6f86a6', '7689a4', '6a7f9e'}
LINE2 = {'50648a', '566c8f', '63829e', '6080a3', '678d9e', '749cad', '6f9cb8', '4ce5f5', '46d9eb'}
LINE1 = {'2a3b5f', '304158', '22355a', '233753', '1c2b44', '263858', '263850', '385275', '3b587b',
         '38536c', '2f4a72', '333d5c', '1b2740', '30475b', '2e4258', '30475e', '34465f', '2f4a61',
         '34506a', '33496d', '344f69', '3a5068', '2a4054', '2b4256', '263b59', '2a465c', '2d485d',
         '25374a', '315469', '31556b', '345066', '365a72', '3c5c76', '41647d', '42697b', '3f6682',
         '466583', '4a6b86', '527f91', '263752', '26364d', '263b51', '263a4e', '263550', '111a2b',
         '172335', '2b5a6b', '203655', '141f36', '0d1727', '0e1727', '0c1626'}
SURF = {
    '05070e': 's0', '060a12': 's0', '05080f': 's0', '080d18': 's0', '020711': 's0',
    '070b14': 's1', '070d19': 's1', '070c16': 's1', '080e19': 's1', '060b14': 's1',
    '080f1c': 's1', '0f1524': 's1', '071026': 's1',
    '0a0f1b': 's2', '0a1120': 's2', '0b1220': 's2', '0b1525': 's2', '0a111d': 's2',
    '09131f': 's2', '0a1220': 's2', '0e1524': 's2', '0e1727': 's2', '0c1626': 's2',
    '0b1725': 's2', '0e1b2d': 's2', '121c2b': 's2', '121a2c': 's2', '101a29': 's2',
    '091120': 's2', '091521': 's2', '091824': 's2', '0a1825': 's2', '0b1826': 's2',
    '0b1927': 's2', '0c1726': 's2', '070d17': 's2', '070d18': 's2', '111a2b': 's2',
    '0d1522': 's3', '0d1825': 's3', '142b3b': 's3', '102638': 's3', '10303b': 's3',
    '153344': 's3', '17384d': 's3', '173b4a': 's3', '103448': 's3', '041018': 's3',
    '041525': 's3', '041625': 's3', '08131c': 's3',
    '090f1a': 's0', '0d1522': 's1', '121c2b': 's2',
    '1e2c4a': 's4', '17293b': 's4', '1b2740': 's4', '1c2b44': 's4', '22355a': 's4',
    '233753': 's4', '263550': 's4', '263858': 's4', '34496b': 's4', '21475e': 's4',
}
ACCENT = {'3be8ff', '7ce7ff', '55eaff', '9beefa', '1e4fd8', '4f8bff', 'e0f7ff',
          '1367c6', '1163bf', '34d4e9', '37d7e8'}
DANGER = {'ff4d6d', 'ff6f88', 'ffb3c1', 'ff9f9f', 'ffc4cf', 'ff6d83', 'ffd8df', 'ffc9dd',
          'ff8f8f', 'ff5c5c', 'fca5a5', 'ffb4b4', 'f4a9b8', 'ff8fb4', 'e06c75', 'f31260',
          'e58a95', 'e58aa0', 'a33c4c', '34131d', '4a2535', '5a2a31', '35202b'}
GOLD = {'f2b33d', 'ffd166', 'ffd98a', 'ffb84d', 'd1b87a', 'd8c48f', 'f2e2b6', 'e6c07b',
        'd19a66', 'ffbd65', 'ffe6b4', 'ffdb9a', 'a86f12', 'dfc184', 'e6c572', '302a20'}
SHADOW_VIOLET = {'a99be8', 'b8a6f5', 'c9baff', '8b7cf6'}
SUCCESS = {'98c379', '8ac8ac', '7fc9a6', '34d399', '4ade80', 'a5f3cf', '35c98a', '8fbf9a',
           '06281b'}
WARNING = {'ff9f1c', 'ff9f6b', 'f5a524', 'ffc107'}
ON_ACCENT = {'041018', '041525', '041625', '08131c', '071026', '0f1524', '171f33', '121a2c',
             '282c34', 'eafcff', '080d18'}
KEEP = {'0000', '000', '000000', '111111', '282c34', 'ffffff00', 'f7f7f7', 'bbb', '444444',
        '5c6370', '56b6c2', '61aeee', 'c678dd', 'bbbbbb', '98c379', 'd19a66', 'e6c07b'}


def parse(h):
    h = h.lstrip('#').lower()
    a = None
    if len(h) == 8:
        a = h[6:]
        h = h[:6]
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    if len(h) != 6:
        return None
    return h, tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)), a


def hsl(rgb):
    r, g, b = [c / 255 for c in rgb]
    hh, l, s = colorsys.rgb_to_hls(r, g, b)
    return round(hh * 360), round(s * 100), round(l * 100)


def classify(key, prop):
    p = parse(key)
    if not p:
        return None
    h6, rgb, alpha = p
    if h6 in KEEP:
        return None
    is_bg = prop in BG_PROPS or prop.startswith('background')
    is_line = ('border' in prop or prop.startswith('outline')) and 'radius' not in prop \
        and 'width' not in prop and 'style' not in prop and 'image' not in prop

    if is_bg and h6 not in LINE1 and h6 not in LINE2:
        if h6 in SURF:
            return 'var(--t-%s)' % SURF[h6]
        if h6 in ACCENT:
            return 'var(--accent)'
        if h6 in DANGER:
            return 'var(--danger)'
        if h6 in GOLD:
            return 'var(--gold)' if h6 not in ('302a20',) else 'var(--t-s4)'
        if h6 in SUCCESS:
            return 'var(--success)'
        if h6 in WARNING:
            return 'var(--warning)'
        if h6 in ON_ACCENT:
            return 'var(--t-s3)'
        if h6 in TEXT_INK or h6 in TEXT_MUTE:
            return 'var(--t-s2)'
        H, S, L = hsl(rgb)
        if S < 30 and L > 94:
            return 'var(--t-s2)'
        if 150 <= H <= 250 and S >= 35 and L >= 45:
            return 'var(--accent)'
        if (H < 20 or H > 340) and S > 55 and L >= 45:
            return 'var(--danger)'
        if 20 <= H < 60 and S > 55 and L >= 45:
            return 'var(--gold)'
        if 80 <= H < 150 and S > 35 and L >= 40:
            return 'var(--success)'
        if L < 7:
            return 'var(--t-s0)'
        if L < 12:
            return 'var(--t-s2)'
        if L < 22:
            return 'var(--t-s3)'
        if L < 34:
            return 'var(--t-s4)'
        return None

    if is_line:
        if h6 in ACCENT or h6 in LINE2:
            return 'var(--accent)' if h6 in ACCENT else 'var(--t-line2)'
        if h6 in LINE1 or h6 in SURF:
            return 'var(--t-line)'
        if h6 in DANGER:
            return 'var(--danger)'
        if h6 in GOLD:
            return 'var(--gold)'
        H, S, L = hsl(rgb)
        if 150 <= H <= 250 and S >= 35 and L >= 45:
            return 'var(--accent)'
        if S < 45 and 28 <= L <= 62:
            return 'var(--t-line)'
        if S < 30 and L > 76:
            return 'var(--t-line)'
        return None

    # foreground
    if h6 in ON_ACCENT:
        return 'var(--t-on-accent)'
    if h6 in TEXT_INK:
        return 'var(--t-ink)'
    if h6 in TEXT_MUTE:
        return 'var(--t-mute)'
    if h6 in TEXT_FAINT:
        return 'var(--t-faint)'
    if h6 in LINE2:
        return 'var(--t-mute)'
    if h6 in LINE1:
        return 'var(--t-faint)'
    if h6 in ACCENT:
        return 'var(--accent)'
    if h6 in DANGER:
        return 'var(--danger)'
    if h6 in GOLD:
        return 'var(--gold)'
    if h6 in SUCCESS:
        return 'var(--success)'
    if h6 in WARNING:
        return 'var(--warning)'
    if h6 in SHADOW_VIOLET:
        return 'var(--shadow-violet)'
    H, S, L = hsl(rgb)
    if 150 <= H <= 250 and S >= 40 and L >= 35:
        return 'var(--accent)'
    if (H < 20 or H > 340) and S >= 55:
        return 'var(--danger)'
    if 20 <= H < 55 and S >= 55:
        return 'var(--gold)'
    if 80 <= H < 150 and S >= 35:
        return 'var(--success)'
    if S < 45:
        if L >= 80:
            return 'var(--t-ink)'
        if L >= 60:
            return 'var(--t-mute)'
        if L >= 40:
            return 'var(--t-faint)'
    return None


def protected_ranges(src):
    """Byte ranges that must not be rewritten."""
    ranges = []
    # @media print { … }  /  @layer theme { … } via brace matching
    for m in re.finditer(r'@(?:media\s+print|layer\s+theme)\s*\{', src):
        i, depth = m.end(), 1
        while i < len(src) and depth:
            if src[i] == '{': depth += 1
            elif src[i] == '}': depth -= 1
            i += 1
        ranges.append((m.start(), i))
    # runs of .hljs rules
    for m in re.finditer(r'(?:\.hljs[^{}]*\{[^{}]*\}\s*)+', src):
        ranges.append((m.start(), m.end()))
    return ranges


hexre = re.compile(r'#([0-9a-fA-F]{3,8})\b')
rgba_re = re.compile(r'rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)')
decl_re = re.compile(r'([-a-zA-Z]+)\s*:\s*([^;{}]+)([;}])')

unknown, report = collections.Counter(), collections.Counter()
changed = 0
out_files = {}

for f in FILES:
    src = open(f, encoding='utf8').read()
    prot = protected_ranges(src)

    def protected(pos):
        return any(a <= pos < b for a, b in prot)

    def repl_decl(m):
        global changed
        prop, val = m.group(1).lower(), m.group(2)
        if protected(m.start()) or prop in SKIP_PROPS or prop.startswith('--tw'):
            return m.group(0)

        def sub_hex(mm):
            global changed
            new = classify(mm.group(1), prop)
            if new is None:
                unknown['#' + mm.group(1).lower()] += 1
                return mm.group(0)
            changed += 1
            report[('#' + mm.group(1).lower(), new)] += 1
            return new

        newval = hexre.sub(sub_hex, val)

        def sub_rgba(mm):
            global changed
            r, g, b = int(mm.group(1)), int(mm.group(2)), int(mm.group(3))
            a = mm.group(4) or '1'
            if (r, g, b) == (59, 232, 255) or (r, g, b) == (79, 139, 255) or (r, g, b) == (30, 79, 216):
                changed += 1
                return 'rgba(var(--accent-rgb), %s)' % a
            H, S, L = hsl((r, g, b))
            if L <= 24 and (S < 62 or 185 <= H <= 255) and prop.startswith('background'):
                slot = 's2' if L >= 6 else 's0'
                changed += 1
                return 'rgba(var(--t-%s-rgb), %s)' % (slot, a)
            if L <= 40 and 185 <= H <= 255 and prop.startswith('border'):
                changed += 1
                return 'rgba(var(--t-line-rgb), %s)' % a
            return mm.group(0)

        newval = rgba_re.sub(sub_rgba, newval)
        if newval == val:
            return m.group(0)
        sep = m.group(0)[len(m.group(1)):m.group(0).index(val, len(m.group(1)))] if val in m.group(0) else ':'
        return m.group(1) + sep + newval + m.group(3)

    out_files[f] = decl_re.sub(repl_decl, src)

print(f"colours rewritten: {changed}")
print(f"\nunmapped literals ({len(unknown)} distinct, {sum(unknown.values())} uses):")
for c, n in unknown.most_common(70):
    pp = parse(c)
    print(f"   {c}  x{n}  H/S/L={hsl(pp[1]) if pp else 'n/a'}")
print("\ntop mappings:")
for (a, b), n in list(report.most_common(20)):
    print(f"   {a:9s} → {b:22s} x{n}")

if WRITE:
    for f, s in out_files.items():
        open(f, 'w', encoding='utf8').write(s)
    print("\nwritten.")
